// Fonte Inter: <link> inserido por script nao bloqueia a primeira pintura
// (o @import que ficava no style.css bloqueava). Fica aqui porque este arquivo
// ja roda no <head> das telas do app, e fora do if abaixo pra valer tambem
// em navegador sem service worker.
{
  const FONTE_INTER = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
  if (!document.querySelector(`link[href="${FONTE_INTER}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONTE_INTER;
    document.head.appendChild(link);
  }
}

// Registra o service worker e recarrega a aba quando uma nova versao assume
// o controle. Sem isso, uma aba ja aberta continua rodando o JS antigo em
// memoria mesmo depois de um deploy trocar o SW — controllerchange so avisa
// que a troca aconteceu, nao recarrega a pagina sozinho.
//
// O PDV (operador/caixa) mantem camera e transacoes na mesma pagina: se uma
// transacao esta em andamento (window.pdvOcupado), espera ela terminar antes
// de recarregar. Carrinho/valores ja ficam salvos em localStorage.
if ('serviceWorker' in navigator) {
  // Na primeira visita o SW assume uma pagina que ja veio nova da rede: nao ha
  // versao antiga pra trocar, entao esse primeiro controllerchange e ignorado.
  let controlada = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js');
  let refreshing = false;
  const ocupado = () => { try { return !!(window.pdvOcupado && window.pdvOcupado()); } catch { return false; } };
  const recarregarQuandoOcioso = () => {
    if (ocupado()) { setTimeout(recarregarQuandoOcioso, 2000); return; }
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlada) { controlada = true; return; }
    if (refreshing) return;
    refreshing = true;
    recarregarQuandoOcioso();
  });
}
