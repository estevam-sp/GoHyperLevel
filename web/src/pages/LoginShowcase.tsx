import { FOLEGO_MARK } from '../theme/brand-icon';
import './LoginShowcase.css';

// Fork Fôlego: vitrine da agência ao lado do login. Os cartões são ilustrações do produto, sem números reais.
const SITE = 'https://folegomarketing.com.br';

export function LoginShowcase() {
  return (
    <aside className="fl-show">
      <img className="fl-mark" src={FOLEGO_MARK} alt="" aria-hidden="true" />
      <div className="fl-cards" aria-hidden="true">
        <div className="fl-card fl-lead">
          <i />
          <span>
            <strong>Novo lead</strong>
            <small>Formulário do anúncio · agora</small>
          </span>
        </div>
        <div className="fl-card fl-chart">
          <small>Demanda gerada</small>
          <div>
            {[34, 48, 41, 62, 55, 74, 68, 92].map((h, i) => <b key={i} style={{ height: `${h}%` }} />)}
          </div>
        </div>
        <div className="fl-card fl-chat">
          <small>WhatsApp · atendimento</small>
          <p>Oi! Vi seu pedido de orçamento. Posso te fazer duas perguntas rápidas?</p>
        </div>
        <div className="fl-card fl-steps">
          <small>Do anúncio à venda</small>
          <span className="done">Lead captado</span>
          <span className="done">Reunião agendada</span>
          <span>Proposta enviada</span>
        </div>
      </div>
      <div className="fl-copy">
        <h2>
          Geramos <em>demanda</em> para a sua empresa vender mais.
        </h2>
        <p>Tráfego, atendimento e CRM num só lugar, para nenhum contato esfriar no meio do caminho.</p>
        <a href={SITE} target="_blank" rel="noreferrer">
          Quero conversar com a Fôlego →
        </a>
      </div>
    </aside>
  );
}
