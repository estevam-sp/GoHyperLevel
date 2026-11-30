import type { Catalog } from '../registry';

/** Português (Brasil) – primeiros passos: o assistente de boas-vindas, o cartão "Primeiros passos", a dica da Academia e o aviso da empresa de treino (web/src/onboarding, web/src/tour/welcome.tsx). */
export default {
  // welcome wizard (onboarding/FirstRun.tsx)
  'Willkommen! Was machst du?': 'Bem-vindo! O que você faz?',
  'Woher kommen deine Daten?': 'De onde vêm os seus dados?',
  'Dein erster Erfolg': 'Sua primeira conquista',
  Überspringen: 'Pular',
  Zurück: 'Voltar',
  Weiter: 'Avançar',
  'Übungs-Firma wird angelegt …': 'Criando a empresa de treino …',
  'Los geht’s': 'Vamos lá',
  'Schritt {n} von {total}': 'Passo {n} de {total}',
  'Wir zeigen dir nur die Bereiche, die du dafür brauchst. Alles andere liegt unter „Mehr“ – nichts wird gelöscht oder gesperrt.':
    'Mostramos só as áreas de que você precisa para isso. Todo o resto fica em “Mais” – nada é excluído nem bloqueado.',
  'Mit echten Daten macht HyperLevel sofort Sinn. Du kannst das jederzeit später nachholen.': 'Com dados reais o HyperLevel já faz sentido de cara. Você pode fazer isso depois, a qualquer momento.',
  'Such dir eine Sache aus, die heute live geht. Die Seite öffnet sich direkt mit dem passenden Dialog.': 'Escolha uma coisa para colocar no ar hoje. A página abre direto com a janela certa.',
  'Danach zeigt dir die Karte „Erste Schritte“ auf dem Dashboard, was noch fehlt.': 'Depois, o cartão “Primeiros passos” no dashboard mostra o que ainda falta.',
  // choices and steps (onboarding/first-run-model.ts)
  'Kontakte importieren': 'Importar contatos',
  'Eine CSV-Datei aus Excel, Google Sheets oder deinem alten Programm hochladen.': 'Envie um arquivo CSV do Excel, do Google Sheets ou do seu sistema antigo.',
  'Umzug aus einem anderen Tool': 'Migrar de outra ferramenta',
  'Kontakte, Deals und Termine aus GoHighLevel, HubSpot, Pipedrive & Co. übernehmen.': 'Traga contatos, negócios e compromissos do GoHighLevel, HubSpot, Pipedrive e outros.',
  'Erst mal üben': 'Praticar primeiro',
  'Eine Übungs-Firma mit erfundenen Kontakten, Terminen und Deals – nichts wird verschickt.': 'Uma empresa de treino com contatos, compromissos e negócios fictícios – nada é enviado.',
  'Leer starten': 'Começar do zero',
  'Ich lege selbst los – Daten kann ich jederzeit später holen.': 'Eu começo por conta própria – posso trazer os dados depois.',
  'Buchungsseite live schalten': 'Colocar uma página de agendamento no ar',
  'Kunden buchen selbst einen Termin bei dir – ein Link für Website, E-Mail und Social Media.': 'Os clientes marcam um horário sozinhos – um link para site, e-mail e redes sociais.',
  'Kontaktformular veröffentlichen': 'Publicar um formulário de contato',
  'Aus einer fertigen Vorlage – jede Anfrage landet als Kontakt in deinem CRM.': 'A partir de um modelo pronto – cada solicitação vira um contato no seu CRM.',
  'Landingpage bauen': 'Criar uma landing page',
  'Eine Seite für dein Angebot – mit Vorlage oder von der KI entworfen.': 'Uma página para a sua oferta – com modelo ou criada pela IA.',
  'Ersten Kurs anlegen': 'Criar o primeiro curso',
  'Lektionen hochladen, Zugang verkaufen oder verschenken.': 'Envie aulas, venda o acesso ou ofereça de graça.',
  'Tour in 10 Minuten': 'Tour de 10 minutos',
  'Menü, Suche, Hilfe und die wichtigsten Bereiche – direkt in der echten Oberfläche.': 'Menu, busca, ajuda e as áreas mais importantes – direto na interface real.',
  // "Erste Schritte" card (onboarding/FirstSteps.tsx)
  'Geschafft – du bist startklar!': 'Pronto – você está preparado!',
  'Erste Schritte': 'Primeiros passos',
  '{done} von {total} erledigt': '{done} de {total} concluídos',
  Ausblenden: 'Ocultar',
  'Live:': 'No ar:',
  'Tour starten': 'Iniciar o tour',
  'Jetzt erledigen': 'Fazer agora',
  // academy hint (tour/welcome.tsx)
  Academy: 'Academia',
  'In 10 Minuten startklar – Academy starten': 'Pronto em 10 minutos – inicie a Academia',
  'Die geführte Tour zeigt dir Menü, Suche, Hilfe und die wichtigsten Bereiche – direkt in der echten Oberfläche, Schritt für Schritt. Danach findest du für jeden Bereich eine eigene Tour.':
    'O tour guiado mostra o menu, a busca, a ajuda e as áreas mais importantes – direto na interface real, passo a passo. Depois você encontra um tour para cada área.',
  'Academy starten': 'Iniciar a Academia',
  'Alle Touren ansehen': 'Ver todos os tours',
  Schließen: 'Fechar',
  // practice company banner (tour/help.tsx#SandboxBanner)
  'Übungs-Firma:': 'Empresa de treino:',
  'Hier ist alles erfunden – probier ruhig alles aus.': 'Aqui tudo é fictício – pode testar à vontade.',
  'E-Mails und SMS werden nur gespeichert, nie verschickt.': 'E-mails e SMS são apenas salvos, nunca enviados.',
  'Zur Akademie': 'Ir para a Academia',
} satisfies Catalog;
