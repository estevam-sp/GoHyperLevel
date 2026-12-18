// Fork Fôlego: página do quiz (3 perguntas de múltipla escolha + contato). Servida pelo CRM em /q/folego/:subconta.
import { escapeHtml } from '../core/template.js';
import { FAIXAS } from './folego-cadencia.js';

export function quizPage(loc: string, pixelId: string): string {
  const faixas = JSON.stringify(FAIXAS);
  const pixel = /^\d+$/.test(pixelId)
    ? `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixelId}');fbq('track','PageView')</script>`
    : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Fôlego Marketing</title>${pixel}
<style>
*{box-sizing:border-box}body{margin:0;font-family:"Helvetica Neue",Helvetica,sans-serif;background:#f4f6fb;color:#0b1b3a}
main{max-width:460px;margin:0 auto;padding:28px 18px}h1{font-size:1.45rem;margin:0 0 18px}
button{width:100%;padding:15px;margin:0 0 10px;border:1px solid #cfd8ea;border-radius:12px;background:#fff;font:inherit;text-align:left;cursor:pointer}
button.go{background:#0445AF;border-color:#0445AF;color:#fff;text-align:center;font-weight:700}
input{width:100%;padding:14px;margin:0 0 10px;border:1px solid #cfd8ea;border-radius:12px;font:inherit}
.err{color:#b3261e;min-height:1.2em}.hp{position:absolute;left:-9999px}
</style></head><body><main id="app"></main>
<script>
var LOC=${JSON.stringify(escapeHtml(loc))},F=${faixas},A={},S=0;
var app=document.getElementById('app');
function ask(title,opts,key){app.innerHTML='';var h=document.createElement('h1');h.textContent=title;app.appendChild(h);
opts.forEach(function(o){var b=document.createElement('button');b.textContent=o[1];b.onclick=function(){A[key]=o[0];S++;step()};app.appendChild(b)})}
function step(){
if(S===0)return ask('Qual é o ramo da empresa?',[['serralheria','Serralheria'],['metalurgica','Metalúrgica']],'nicho');
if(S===1)return ask('Qual é o seu cargo?',[['dono','Dono(a)'],['socio','Sócio(a)'],['filho','Filho(a) do dono'],['gerente','Gerente'],['funcionario','Funcionário(a)']],'cargo');
if(S===2)return ask('Faturamento por mês?',F[A.nicho].map(function(f,i){return[i,f[1]]}),'faturamento');
if(S===3)return ask('Quantas pessoas trabalham aí?',[['so','Só eu'],['2a4','De 2 a 4'],['5a9','De 5 a 9'],['10','10 ou mais']],'equipe');
app.innerHTML='<h1>Para onde mandamos o retorno?</h1><form><input name="nome" placeholder="Seu nome" required autocomplete="name"><input name="whatsapp" placeholder="WhatsApp com DDD" required inputmode="tel" autocomplete="tel"><input name="email" type="email" placeholder="E-mail" autocomplete="email"><input name="empresa" placeholder="Empresa ou @ do Instagram"><input name="_hp" class="hp" tabindex="-1" autocomplete="off"><button class="go">Enviar</button><p class="err"></p></form>';
var form=app.querySelector('form');form.onsubmit=function(e){e.preventDefault();var btn=form.querySelector('.go');btn.disabled=true;
var d=Object.assign({},A);new FormData(form).forEach(function(v,k){d[k]=v});d.utm_campaign=new URLSearchParams(location.search).get('utm_campaign')||'';
fetch('/api/public/folego-quiz/'+LOC,{method:'POST',headers:{'content-type':'application/json','x-pghl':'1'},body:JSON.stringify(d)}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(r){
if(!r.ok){btn.disabled=false;form.querySelector('.err').textContent=r.j.error||'Não deu certo, tente de novo.';return}
if(r.j.fits&&window.fbq)fbq('track','Lead');app.innerHTML='<h1>Recebido!</h1><p>Vamos te chamar no WhatsApp.</p>'}).catch(function(){btn.disabled=false;form.querySelector('.err').textContent='Sem conexão, tente de novo.'})}}
step();
</script></body></html>`;
}
