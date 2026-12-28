// Carrega a biblioteca de planilha (SheetJS, ~200 KB comprimida) so quando a
// pessoa importa um arquivo ou baixa um modelo, em vez de em toda abertura
// da pagina.
const URL_XLSX = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const TIMEOUT_MS = 20000;

let promessa = null;

// Resolve com window.XLSX. Chamadas em paralelo dividem a mesma promise (uma
// tag so). Em erro ou timeout, remove a tag e zera o estado, entao a proxima
// chamada tenta de novo.
export function carregarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (promessa) return promessa;

  promessa = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const falhar = () => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      promessa = null;
      reject(new Error('Biblioteca de planilha não carregou. Verifique a conexão e tente de novo.'));
    };
    const timer = setTimeout(falhar, TIMEOUT_MS);
    script.onload = () => {
      if (!window.XLSX) return falhar();
      clearTimeout(timer);
      resolve(window.XLSX);
    };
    script.onerror = falhar;
    script.src = URL_XLSX;
    document.head.appendChild(script);
  });
  return promessa;
}
