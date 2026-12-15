// Fork Fôlego: equipe da subconta. Quem tem a área "team" cria e edita logins só desta subconta, sem virar admin da agência.
import type { App, Module } from '../core/app.js';
import { HttpError, bad, notFound, str, type Ctx } from '../core/http.js';
import { PERMISSIONS, cleanPermissions, grants, type Permission } from '../core/permissions.js';
import { hashPasswordAsync, id, now } from '../core/util.js';
import { forgetUser } from '../services/user-erase.js';
import { checkPassword } from './core.js';
import { checkUsers } from './saas-gate.js';

type Row = { id: string; email: string; name: string; role: string; locations: string; permissions: string | null; password_hash: string };

const ALL = Object.keys(PERMISSIONS) as Permission[];
const list = (json: string | null): string[] => JSON.parse(json || '[]');

/** As áreas que a pessoa logada pode dar a outra: as que ela mesma tem e pode alterar. */
function grantable(app: App, ctx: Ctx): Permission[] {
  const u = ctx.user!;
  if (u.role === 'admin') return ALL;
  const role = app.db.get<{ readonly: string }>('SELECT t.readonly FROM user_role_templates u JOIN role_templates t ON t.id = u.template_id WHERE u.user_id = ?', u.id);
  const readonly = list(role?.readonly ?? null);
  const mine = u.permissions;
  return ALL.filter((p) => (!mine || grants(mine, p)) && !readonly.includes(p));
}

/** Só logins comuns desta única subconta, sem nenhuma área acima das de quem edita. */
function editable(ctx: Ctx, mine: Permission[], u: Row): boolean {
  if (u.id === ctx.user!.id || u.role === 'admin') return false;
  const locations = list(u.locations);
  if (locations.length !== 1 || locations[0] !== ctx.locationId) return false;
  if (u.permissions === null) return mine.length === ALL.length;
  return list(u.permissions).every((p) => (mine as string[]).includes(p));
}

export const folegoTeamModule: Module = {
  name: 'folego-team',
  register(app) {
    const { db, router } = app;

    const person = (ctx: Ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'A equipe só pode ser alterada com login, não por chave de API');
    };
    const areas = (ctx: Ctx, value: unknown, mine: Permission[]): Permission[] => {
      const wanted = cleanPermissions(value) ?? [];
      if (!wanted.length) throw bad('Escolha pelo menos uma área');
      // cleanPermissions acrescenta "tasks" junto de "contacts"; só vale se quem edita também puder.
      const out = wanted.filter((p) => mine.includes(p));
      if (wanted.some((p) => !mine.includes(p) && p !== 'tasks')) throw new HttpError(403, 'Você não pode liberar uma área que não tem');
      return out;
    };
    const target = (ctx: Ctx, mine: Permission[]): Row => {
      const u = db.get<Row>('SELECT * FROM users WHERE id = ?', ctx.params.id);
      if (!u || !list(u.locations).includes(ctx.locationId)) throw notFound('Pessoa não encontrada');
      if (!editable(ctx, mine, u)) throw new HttpError(403, 'Você não pode alterar este acesso');
      return u;
    };
    const signOut = (userId: string) => db.run('DELETE FROM sessions WHERE user_id = ?', userId);

    router.get('/api/folego/team', 'location', (ctx) => {
      const mine = grantable(app, ctx);
      const members = db
        .all<Row>("SELECT * FROM users WHERE role = 'member' ORDER BY name")
        .filter((u) => {
          const locations = list(u.locations);
          // Quem atende várias subcontas é da agência: o cliente não vê.
          return locations.includes(ctx.locationId) && (ctx.user!.role === 'admin' || locations.length === 1 || u.id === ctx.user!.id);
        })
        .map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          permissions: u.permissions === null ? null : list(u.permissions),
          me: u.id === ctx.user!.id,
          editable: editable(ctx, mine, u),
        }));
      return { members, areas: mine };
    });

    router.post('/api/folego/team', 'location', async (ctx) => {
      person(ctx);
      const mine = grantable(app, ctx);
      const email = str(ctx.body?.email, 'E-mail', { required: true, max: 200 }).trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('E-mail inválido');
      const permissions = areas(ctx, ctx.body?.permissions, mine);
      const password = checkPassword(ctx.body?.password, 'Senha');
      const password_hash = await hashPasswordAsync(password);
      checkUsers(app, { ...ctx, method: 'POST', body: { locations: [ctx.locationId] } });
      if (db.get('SELECT id FROM users WHERE email = ?', email)) throw bad('Este e-mail não pode ser usado. Escolha outro.');
      const u = { id: id(), email, name: str(ctx.body?.name, 'Nome', { max: 120 }) || email, password_hash, role: 'member', locations: [ctx.locationId], permissions, created_at: now() };
      db.insert('users', u);
      app.services.audit?.({ ctx, action: 'team.member.create', summary: email });
      return { id: u.id };
    });

    router.put('/api/folego/team/:id', 'location', async (ctx) => {
      person(ctx);
      const mine = grantable(app, ctx);
      const patch: Record<string, any> = {};
      if (ctx.body?.name !== undefined) patch.name = str(ctx.body.name, 'Nome', { required: true, max: 120 });
      if (ctx.body?.permissions !== undefined) patch.permissions = areas(ctx, ctx.body.permissions, mine);
      if (ctx.body?.password) patch.password_hash = await hashPasswordAsync(checkPassword(ctx.body.password, 'Senha'));
      // Confere depois do await: o acesso pode ter mudado enquanto a senha era processada.
      const u = target(ctx, mine);
      db.tx(() => {
        db.update('users', u.id, patch);
        // Áreas escolhidas à mão deixam de seguir o cargo da agência.
        if (patch.permissions && JSON.stringify([...patch.permissions].sort()) !== JSON.stringify(list(u.permissions).sort())) db.run('DELETE FROM user_role_templates WHERE user_id = ?', u.id);
        if (patch.password_hash) signOut(u.id);
      });
      app.services.audit?.({ ctx, action: 'team.member.update', summary: u.email });
      return { ok: true };
    });

    router.delete('/api/folego/team/:id', 'location', (ctx) => {
      person(ctx);
      const u = target(ctx, grantable(app, ctx));
      db.tx(() => {
        signOut(u.id);
        if (db.run('DELETE FROM users WHERE id = ?', u.id).changes) forgetUser(app, u.id);
      });
      app.services.audit?.({ ctx, action: 'team.member.delete', summary: u.email });
      return { ok: true };
    });
  },
};
