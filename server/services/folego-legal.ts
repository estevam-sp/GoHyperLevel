// Fork Fôlego: páginas públicas exigidas pelo Google (apresentação, privacidade, termos). Só existem no domínio da agência.
import type { App } from '../core/app.js';
import { HttpError, html } from '../core/http.js';

/** Dados que aparecem nas páginas. CNPJ e razão social entram aqui; vazio = a linha não aparece. */
export const EMPRESA = {
  host: 'app.folegomarketing.com.br',
  nome: 'Fôlego Marketing',
  razaoSocial: '',
  cnpj: '',
  email: 'contato@folegomarketing.com.br',
  atualizado: '20 de dezembro de 2026',
};

const quem = () => `${EMPRESA.razaoSocial || EMPRESA.nome}${EMPRESA.cnpj ? `, CNPJ ${EMPRESA.cnpj}` : ''}`;
const mail = () => `<a href="mailto:${EMPRESA.email}">${EMPRESA.email}</a>`;

const page = (title: string, body: string) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} – ${EMPRESA.nome}</title>
<style>
body{font:16px/1.65 "Helvetica Neue",Helvetica,sans-serif;color:#131722;background:#fff;margin:0}
main,header,footer{max-width:720px;margin:0 auto;padding:20px}
header{font-weight:700;color:#0445af;font-size:20px}
h1{font-size:30px;line-height:1.2}h2{font-size:19px;margin-top:32px}
a{color:#0445af}footer{border-top:1px solid #e3e6ee;font-size:14px;color:#566}
</style></head><body>
<header>${EMPRESA.nome}</header>
<main><h1>${title}</h1>${body}</main>
<footer><a href="/sobre">Sobre</a> · <a href="/privacidade">Política de Privacidade</a> · <a href="/termos">Termos de Serviço</a> · <a href="/">Entrar</a><br>${quem()} · ${mail()}</footer>
</body></html>`;

const sobre = () => `
<p>Este é o sistema de CRM da ${EMPRESA.nome}. Ele é usado pela nossa equipe e pelos nossos clientes para organizar o atendimento comercial.</p>
<h2>O que o sistema faz</h2>
<ul>
<li>Guarda contatos e acompanha cada negociação em um funil de vendas.</li>
<li>Reúne as conversas de WhatsApp, e-mail e redes sociais.</li>
<li>Marca reuniões e envia lembretes. Quando o usuário conecta a conta Google, lê os horários ocupados e cria os eventos na Google Agenda, com link do Google Meet.</li>
<li>Envia mensagens automáticas configuradas pelo usuário e ajuda a responder com um assistente de inteligência artificial.</li>
<li>Mostra resultados de campanhas de anúncios das contas que o usuário conectar.</li>
</ul>
<p>O acesso é restrito a usuários autorizados. Dúvidas: ${mail()}.</p>
<p>Veja a <a href="/privacidade">Política de Privacidade</a> e os <a href="/termos">Termos de Serviço</a>.</p>`;

const privacidade = () => `
<p>Atualizada em ${EMPRESA.atualizado}. Esta política explica como ${quem()} trata dados pessoais neste sistema, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018, LGPD).</p>
<h2>1. Nosso papel</h2>
<p>Somos <strong>controladores</strong> dos dados dos nossos usuários, clientes e interessados. Quando um cliente usa o sistema para atender os próprios contatos, o cliente é o controlador desses dados e nós atuamos como <strong>operadores</strong>, seguindo as instruções dele. Cabe ao cliente ter base legal para tratar e contatar essas pessoas.</p>
<h2>2. Dados tratados</h2>
<ul>
<li>Cadastro e acesso: nome, e-mail, telefone, empresa, registros de acesso e endereço IP.</li>
<li>Contatos e negociações inseridos no sistema ou recebidos por formulários.</li>
<li>Mensagens, áudios e arquivos trocados pelos canais conectados.</li>
<li>Agenda: reuniões marcadas e dados dos participantes.</li>
<li>Dados de campanhas de anúncios das contas conectadas.</li>
</ul>
<h2>3. Para que usamos</h2>
<p>Prestar o serviço, atender e responder, marcar reuniões, enviar as mensagens configuradas pelo usuário, gerar relatórios, manter a segurança e cumprir obrigações legais. As bases legais são execução de contrato, legítimo interesse, consentimento e obrigação legal.</p>
<h2>4. Dados do Google</h2>
<p>A conexão com a conta Google é opcional e feita pelo próprio usuário. Usamos o acesso apenas para as funções que ele ativar: ler a disponibilidade e criar, alterar e excluir eventos na Google Agenda e, se conectado, consultar e administrar as campanhas do Google Ads. Os acessos ficam armazenados de forma criptografada e podem ser removidos a qualquer momento no sistema ou em <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
<p>Não vendemos dados do Google, não os usamos para publicidade e não os usamos para treinar modelos de inteligência artificial. Pessoas não os leem, salvo com autorização do usuário, por segurança ou por exigência legal.</p>
<p>O uso e a transferência, para qualquer outro aplicativo, de informações recebidas das APIs do Google seguirão a <a href="https://developers.google.com/terms/api-services-user-data-policy">Política de Dados do Usuário dos Serviços de API do Google</a>, incluindo os requisitos de Uso Limitado.</p>
<p lang="en">${EMPRESA.nome}'s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.</p>
<h2>5. Inteligência artificial</h2>
<p>Quando o assistente está ligado, o texto das conversas e os dados necessários para responder são enviados a um provedor de inteligência artificial contratado. As respostas são automáticas e podem conter erros.</p>
<h2>6. Compartilhamento</h2>
<p>Compartilhamos dados somente com fornecedores necessários ao serviço (hospedagem, envio de e-mail, WhatsApp e demais canais conectados, Google, Meta e provedores de inteligência artificial) e com autoridades quando a lei exigir. Não vendemos dados pessoais. Alguns fornecedores ficam fora do Brasil, o que envolve transferência internacional nos termos da LGPD.</p>
<h2>7. Guarda e segurança</h2>
<p>Guardamos os dados enquanto durar a relação ou enquanto houver obrigação legal. Usamos conexão criptografada, controle de acesso e cópias de segurança. Nenhum sistema é totalmente imune a incidentes; se houver um com risco relevante, comunicaremos os afetados e a autoridade competente.</p>
<h2>8. Seus direitos</h2>
<p>Você pode pedir confirmação, acesso, correção, anonimização, exclusão, portabilidade, informação sobre compartilhamento e revogar o consentimento. Escreva para ${mail()}. Se o dado foi inserido por um cliente nosso, encaminharemos o pedido a ele. Para parar de receber mensagens, basta responder pedindo.</p>
<h2>9. Cookies</h2>
<p>Usamos cookies necessários para manter o login e a segurança. Páginas de captação podem usar o pixel da Meta para medir anúncios.</p>
<h2>10. Mudanças e contato</h2>
<p>Podemos atualizar esta política; a data acima indica a versão atual. Encarregado pelo tratamento de dados: ${mail()}.</p>`;

const termos = () => `
<p>Atualizados em ${EMPRESA.atualizado}. Ao usar este sistema, você concorda com estes termos. O serviço é oferecido por ${quem()}. Condições comerciais de contrato assinado prevalecem sobre este texto.</p>
<h2>1. O serviço</h2>
<p>Sistema de CRM, atendimento, agenda, automações e relatórios. Funções podem ser criadas, alteradas ou retiradas.</p>
<h2>2. Conta</h2>
<p>O acesso é pessoal. O usuário guarda a própria senha e responde pelo que for feito com ela, e deve avisar imediatamente em caso de uso indevido.</p>
<h2>3. Uso permitido</h2>
<p>É proibido usar o sistema para spam, envio a quem não autorizou ou pediu para parar, conteúdo ilegal, enganoso ou discriminatório, violação de direitos de terceiros ou tentativa de burlar a segurança. Podemos suspender o acesso em caso de violação.</p>
<h2>4. Responsabilidade sobre contatos e mensagens</h2>
<p>O cliente é o único responsável pela origem dos contatos, pela base legal para contatá-los (LGPD), pelo conteúdo das mensagens, pelas ofertas, preços e promessas feitas, e pelo cumprimento das regras de cada canal.</p>
<h2>5. WhatsApp e serviços de terceiros</h2>
<p>A conexão de WhatsApp por QR code <strong>não é a API oficial da Meta</strong>. O WhatsApp pode limitar, suspender ou banir números, sem aviso. O usuário conhece e assume esse risco. Também não respondemos por falhas, mudanças de regras, preços ou bloqueios de WhatsApp, Meta, Google, provedores de e-mail, hospedagem, inteligência artificial e outros terceiros.</p>
<h2>6. Inteligência artificial e automações</h2>
<p>Respostas do assistente e mensagens automáticas podem conter erros ou não ser enviadas. O usuário deve configurar, testar e acompanhar o que envia.</p>
<h2>7. Disponibilidade e dados</h2>
<p>Buscamos manter o sistema no ar, mas ele é fornecido no estado em que se encontra, sem garantia de funcionamento ininterrupto. Manutenções e falhas podem ocorrer. O usuário deve manter cópia das informações essenciais ao seu negócio.</p>
<h2>8. Resultados</h2>
<p>Não garantimos número de contatos, vendas, faturamento ou retorno sobre investimento.</p>
<h2>9. Limitação de responsabilidade</h2>
<p>Na máxima extensão permitida em lei, não respondemos por lucros cessantes, perda de chance, danos indiretos ou perda de dados causada por terceiros ou pelo próprio usuário. Nossa responsabilidade total fica limitada ao valor pago pelo cliente pelo sistema nos 12 meses anteriores ao fato. Nada aqui afasta direitos que a lei não permite afastar.</p>
<h2>10. Indenização</h2>
<p>O usuário ressarcirá perdas, multas e custos que tivermos por uso em desacordo com estes termos ou com a lei.</p>
<h2>11. Encerramento</h2>
<p>O acesso pode ser encerrado conforme o contrato ou em caso de violação. Peça a exportação dos seus dados em até 30 dias após o encerramento; depois disso eles podem ser apagados, salvo guarda exigida em lei.</p>
<h2>12. Lei e foro</h2>
<p>Aplica-se a lei brasileira. Fica eleito o foro da comarca da sede da ${EMPRESA.nome}, ressalvado o foro garantido por lei ao consumidor.</p>
<h2>13. Contato</h2>
<p>${mail()}</p>`;

export function registerLegal(app: App) {
  for (const [path, title, body] of [
    ['/sobre', 'CRM para atendimento e vendas', sobre],
    ['/privacidade', 'Política de Privacidade', privacidade],
    ['/termos', 'Termos de Serviço', termos],
  ] as const) {
    app.router.get(path, 'public', (ctx) => {
      // Nos domínios de clientes (white-label) estas páginas não existem.
      const host = String(ctx.req.headers.host ?? '').split(':')[0].toLowerCase();
      if (![EMPRESA.host, 'localhost', '127.0.0.1'].includes(host)) throw new HttpError(404, 'Página não encontrada');
      return html(page(title, body()));
    });
  }
}
