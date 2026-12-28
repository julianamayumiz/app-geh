// Testes automatizados das firestore.rules — Fases 1 e 4 da auditoria de robustez.
// Roda contra o Firestore Emulator local, NUNCA toca em dados reais.
// Uso: npm test (dispara o emulador, roda os testes, derruba o emulador).
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  doc, setDoc, updateDoc, deleteDoc, addDoc, getDoc, getDocs, collection,
  query, where, serverTimestamp, runTransaction, onSnapshot,
} from 'firebase/firestore';

const __dirname = dirname(fileURLToPath(import.meta.url));

// `firebase emulators:exec` seta FIRESTORE_EMULATOR_HOST tipo "127.0.0.1:8080".
// Se rodar sem isso (emulador já de pé em outro terminal), cai no default.
const [emuHost, emuPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const emuPort = parseInt(emuPortStr, 10);

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok    ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  FALHA ${name}`);
    console.log(`        ${err.message.split('\n')[0]}`);
  }
}

async function main() {
  const rulesPath = join(__dirname, '..', '..', 'firestore.rules');
  const testEnv = await initializeTestEnvironment({
    projectId: 'geh-rules-test',
    firestore: {
      rules: readFileSync(rulesPath, 'utf8'),
      host: emuHost,
      port: emuPort,
    },
  });

  const UID_ADMIN = 'admin1';
  const UID_SUPER = 'super1';
  const UID_OPERADOR = 'operador1';
  const UID_RECEPCAO = 'recepcao1';
  const UID_CAIXA = 'caixa1';
  const EMAIL_SUPER = 'juliana.mayumi14@gmail.com';

  // Seed de dados ignorando as rules — isso é setup, não é o que estamos testando.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'usuarios', UID_ADMIN), { nome: 'Admin Teste', email: 'admin@teste.com', papel: 'admin', ativo: true });
    await setDoc(doc(db, 'usuarios', UID_SUPER), { nome: 'Juliana', email: EMAIL_SUPER, papel: 'admin', ativo: true });
    await setDoc(doc(db, 'usuarios', UID_OPERADOR), { nome: 'Operador Teste', email: 'operador@teste.com', papel: 'operador', ativo: true });
    await setDoc(doc(db, 'usuarios', UID_RECEPCAO), { nome: 'Recepção Teste', email: 'recepcao@teste.com', papel: 'recepcao', ativo: true });
    await setDoc(doc(db, 'usuarios', UID_CAIXA), { nome: 'Caixa Teste', email: 'caixa@teste.com', papel: 'caixa', ativo: true });
    await setDoc(doc(db, 'produtos', 'prod1'), { nome: 'Brigadeiro', preco: 3.5, estoque: 100, categoria: 'Doces' });
    await setDoc(doc(db, 'clientes', 'cli1'), { saldo: 50 });
    await setDoc(doc(db, 'vendas', 'venda1'), {
      clienteId: 'cli1', eventoId: 'ev1', total: 10, operadorId: UID_OPERADOR,
      itens: [{ produtoId: 'prod1', nome: 'Brigadeiro', qtd: 2, subtotal: 10 }], criadoEm: null,
    });
    await setDoc(doc(db, 'eventos', 'ev1'), { nome: 'Evento Teste', status: 'ativo', categoriasIngresso: [] });
    await setDoc(doc(db, 'convites_antecipados', 'conv1'), {
      eventoId: 'ev1', familia: 'Silva', numero: '001', nome: 'João', categoria: 'Adulto',
      pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
    // Fase 5 — familias e convites vinculados a elas (acesso público por código)
    await setDoc(doc(db, 'familias', 'fam1abcdefghij1234567890'), { nome: 'Silva', ativo: true, criadoEm: null });
    await setDoc(doc(db, 'familias', 'fam2abcdefghij1234567890'), { nome: 'Tanaka', ativo: false, criadoEm: null });
    await setDoc(doc(db, 'convites_antecipados', 'convFam1'), {
      eventoId: 'ev1', familiaId: 'fam1abcdefghij1234567890', familia: 'Silva', numero: '010',
      nome: '', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
    await setDoc(doc(db, 'convites_antecipados', 'convFam2'), {
      eventoId: 'ev1', familiaId: 'fam2abcdefghij1234567890', familia: 'Tanaka', numero: '011',
      nome: '', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
    await setDoc(doc(db, 'convites_antecipados', 'convFamCurto'), {
      eventoId: 'ev1', familiaId: 'curto', familia: 'Curto', numero: '012',
      nome: '', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
    // familiaId aponta pra uma familias/{id} que não existe (órfão).
    await setDoc(doc(db, 'convites_antecipados', 'convFamOrfao'), {
      eventoId: 'ev1', familiaId: 'famOrfaoxxxxxxxxxxxxxxxx', familia: 'Orfao', numero: '013',
      nome: '', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
    // Convite importado via planilha, familiaId explicitamente null (formato real do import).
    await setDoc(doc(db, 'convites_antecipados', 'convFamNull'), {
      eventoId: 'ev1', familiaId: null, familia: 'Planilha', numero: '014',
      nome: 'Alguém', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    });
  });

  // O papel/ativo agora vem do custom claim do token (não mais de um
  // get(/usuarios/uid) dentro das rules — ver firestore.rules). O 2º
  // argumento de authenticatedContext vira o token do usuário simulado,
  // então simulamos exatamente o que a Cloud Function sincronizarClaimsUsuario
  // grava depois de ler o doc /usuarios/{uid} correspondente.
  const adminDb = testEnv.authenticatedContext(UID_ADMIN, { email: 'admin@teste.com', papel: 'admin', ativo: true }).firestore();
  const superDb = testEnv.authenticatedContext(UID_SUPER, { email: EMAIL_SUPER }).firestore(); // sem claim de propósito — super-admin passa só pelo e-mail
  const operadorDb = testEnv.authenticatedContext(UID_OPERADOR, { email: 'operador@teste.com', papel: 'operador', ativo: true }).firestore();
  const recepcaoDb = testEnv.authenticatedContext(UID_RECEPCAO, { email: 'recepcao@teste.com', papel: 'recepcao', ativo: true }).firestore();
  const caixaDb = testEnv.authenticatedContext(UID_CAIXA, { email: 'caixa@teste.com', papel: 'caixa', ativo: true }).firestore();
  const semAuthDb = testEnv.unauthenticatedContext().firestore();

  console.log('\n== produtos (P0: operador só move estoque+vendidos, juntos e coerentes) ==');
  // Cada teste recomeça de um produto conhecido (seed ignora as rules).
  const resetProd = (id, dados) => testEnv.withSecurityRulesDisabled(
    (ctx) => setDoc(doc(ctx.firestore(), 'produtos', id), dados));
  const BASE = { nome: 'Brigadeiro', preco: 3.5, estoque: 100, vendidos: 0, categoria: 'Doces', estoquePlanejado: 200 };
  const COM_VENDIDOS = { ...BASE, estoque: 90, vendidos: 10 };
  const upd = (db, dados) => updateDoc(doc(db, 'produtos', 'prodX'), dados);

  await test('operador PODE vender em produto novo (vendidos 0): estoque -3, vendidos +3', async () => {
    await resetProd('prodX', BASE);
    await assertSucceeds(upd(operadorDb, { estoque: 97, vendidos: 3 }));
  });
  await test('operador PODE vender em produto que já tem vendidos', async () => {
    await resetProd('prodX', COM_VENDIDOS);
    await assertSucceeds(upd(operadorDb, { estoque: 88, vendidos: 12 }));
  });
  await test('operador PODE vender até zerar o estoque', async () => {
    await resetProd('prodX', { ...BASE, estoque: 2 });
    await assertSucceeds(upd(operadorDb, { estoque: 0, vendidos: 2 }));
  });
  await test('operador NÃO PODE reescrever o nome do produto', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { nome: 'Hackeado' }));
  });
  await test('operador NÃO PODE alterar o preço (nem junto de uma venda válida)', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { preco: 0.01 }));
    await assertFails(upd(operadorDb, { estoque: 99, vendidos: 1, preco: 0.01 }));
  });
  await test('operador NÃO PODE alterar estoquePlanejado (nem junto de uma venda válida)', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { estoquePlanejado: 1 }));
    await assertFails(upd(operadorDb, { estoque: 99, vendidos: 1, estoquePlanejado: 1 }));
  });
  await test('operador NÃO PODE mexer só no estoque (sem somar em vendidos)', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { estoque: 90 }));
  });
  await test('operador NÃO PODE mandar estoque negativo', async () => {
    await resetProd('prodX', { ...BASE, estoque: 2 });
    await assertFails(upd(operadorDb, { estoque: -1, vendidos: 3 }));
  });
  await test('operador NÃO PODE mandar vendidos negativo', async () => {
    await resetProd('prodX', COM_VENDIDOS);
    await assertFails(upd(operadorDb, { estoque: 91, vendidos: -1 }));
  });
  await test('operador NÃO PODE mandar estoque/vendidos decimais ou texto', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { estoque: 99.5, vendidos: 0.5 }));
    await assertFails(upd(operadorDb, { estoque: 99, vendidos: '1' }));
    await assertFails(upd(operadorDb, { estoque: '99', vendidos: 1 }));
  });
  // Invariante das rules: estoque + vendidos nao muda numa venda. A soma e igual
  // no doc velho e no atual, entao nao quebra vendas simultaneas (ver TX abaixo).
  await test('operador NÃO PODE gravar par arbitrário (estoque 9999, vendidos 0)', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { estoque: 9999, vendidos: 0 }));
  });
  await test('operador NÃO PODE subir o estoque nem zerar vendidos', async () => {
    await resetProd('prodX', COM_VENDIDOS);
    await assertFails(upd(operadorDb, { estoque: 95, vendidos: 10 }));
    await assertFails(upd(operadorDb, { estoque: 90, vendidos: 0 }));
  });
  await test('operador NÃO PODE mandar deltas diferentes (estoque -5, vendidos +3)', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(operadorDb, { estoque: 95, vendidos: 3 }));
    await assertFails(upd(operadorDb, { estoque: 99, vendidos: 50 }));
  });
  await test('operador NÃO PODE vender em produto sem o campo vendidos (todo produto nasce com ele)', async () => {
    await testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'produtos', 'prodX'),
      { nome: 'Antigo', preco: 1, estoque: 10, categoria: 'x' }));
    await assertFails(upd(operadorDb, { estoque: 9, vendidos: 1 }));
  });
  await test('caixa e recepção NÃO PODEM atualizar produto', async () => {
    await resetProd('prodX', BASE);
    await assertFails(upd(caixaDb, { estoque: 99, vendidos: 1 }));
    await assertFails(upd(recepcaoDb, { estoque: 99, vendidos: 1 }));
  });
  await test('operador NÃO PODE criar nem apagar produto', async () => {
    await assertFails(setDoc(doc(operadorDb, 'produtos', 'novo'), { ...BASE }));
    await resetProd('prodX', BASE);
    await assertFails(deleteDoc(doc(operadorDb, 'produtos', 'prodX')));
  });
  await test('admin AINDA PODE editar qualquer campo do produto, inclusive estoquePlanejado (regressão)', async () => {
    await resetProd('prodX', BASE);
    await assertSucceeds(upd(adminDb, { nome: 'Brigadeiro Gourmet', preco: 4, estoquePlanejado: 300 }));
  });

  console.log('\n== produtos: transações (várias vendas e vários produtos) ==');
  // Mesmo formato da TX de js/views/venda.js: lê dentro da TX e grava estoque+vendidos juntos.
  const venderTx = (db, itens) => runTransaction(db, async (tx) => {
    const refs = itens.map(i => doc(db, 'produtos', i.id));
    const snaps = await Promise.all(refs.map(r => tx.get(r)));
    itens.forEach((i, k) => {
      const d = snaps[k].data();
      tx.update(refs[k], { estoque: d.estoque - i.qtd, vendidos: (Number(d.vendidos) || 0) + i.qtd });
    });
  });
  await test('TX com vários produtos grava estoque+vendidos coerentes em todos', async () => {
    await resetProd('pA', { ...BASE, estoque: 50 });
    await resetProd('pB', { ...BASE, estoque: 40, vendidos: 5 });
    await resetProd('pC', { ...BASE, estoque: 30 });
    await assertSucceeds(venderTx(operadorDb, [{ id: 'pA', qtd: 2 }, { id: 'pB', qtd: 3 }, { id: 'pC', qtd: 1 }]));
    let lido;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      lido = {
        a: (await getDoc(doc(db, 'produtos', 'pA'))).data(),
        b: (await getDoc(doc(db, 'produtos', 'pB'))).data(),
        c: (await getDoc(doc(db, 'produtos', 'pC'))).data(),
      };
    });
    if (lido.a.estoque !== 48 || lido.a.vendidos !== 2) throw new Error('pA incoerente');
    if (lido.b.estoque !== 37 || lido.b.vendidos !== 8) throw new Error('pB incoerente');
    if (lido.c.estoque !== 29 || lido.c.vendidos !== 1) throw new Error('pC incoerente');
  });
  await test('vendas simultâneas no mesmo produto não perdem incremento', async () => {
    await resetProd('pS', { ...BASE, estoque: 100 });
    const qtds = [1, 2, 3, 4, 5, 1, 2, 3];
    await Promise.all(qtds.map(q => assertSucceeds(venderTx(operadorDb, [{ id: 'pS', qtd: q }]))));
    const soma = qtds.reduce((s, q) => s + q, 0);
    let d;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      d = (await getDoc(doc(ctx.firestore(), 'produtos', 'pS'))).data();
    });
    if (d.vendidos !== soma) throw new Error(`vendidos=${d.vendidos}, esperado ${soma}`);
    if (d.estoque !== 100 - soma) throw new Error(`estoque=${d.estoque}, esperado ${100 - soma}`);
  });

  console.log('\n== produtos: listener (permissão e recuperação) ==');
  await test('operador PODE ouvir produtos em tempo real (onSnapshot)', () => new Promise((resolve, reject) => {
    const unsub = onSnapshot(collection(operadorDb, 'produtos'),
      () => { unsub(); resolve(); },
      (e) => { reject(e); });
    setTimeout(() => { unsub(); reject(new Error('timeout')); }, 5000);
  }));
  await test('sem permissão, o onSnapshot entrega o erro ao callback (base da recuperação)', () => new Promise((resolve, reject) => {
    const unsub = onSnapshot(collection(semAuthDb, 'produtos'),
      () => { unsub(); reject(new Error('leu sem permissão')); },
      (e) => { unsub(); e.code === 'permission-denied' ? resolve() : reject(e); });
    setTimeout(() => { unsub(); reject(new Error('timeout')); }, 5000);
  }));
  await test('depois de um erro, novo listener com permissão volta a funcionar', async () => {
    await new Promise((resolve) => {
      const u = onSnapshot(collection(semAuthDb, 'produtos'), () => {}, () => { u(); resolve(); });
    });
    await new Promise((resolve, reject) => {
      const u = onSnapshot(collection(operadorDb, 'produtos'), () => { u(); resolve(); }, reject);
    });
  });

  console.log('\n== vendas (P0: payload validado no servidor) ==');
  await test('operador PODE criar venda válida', () =>
    assertSucceeds(addDoc(collection(operadorDb, 'vendas'), {
      clienteId: 'cli1', total: 10,
      itens: [{ produtoId: 'prod1', nome: 'Brigadeiro', qtd: 2, subtotal: 10 }],
      operadorId: UID_OPERADOR, criadoEm: serverTimestamp(),
    }))
  );
  await test('operador NÃO PODE criar venda com total zero/negativo', () =>
    assertFails(addDoc(collection(operadorDb, 'vendas'), {
      clienteId: 'cli1', total: 0, itens: [{ produtoId: 'prod1', qtd: 1 }],
    }))
  );
  await test('operador NÃO PODE criar venda sem itens', () =>
    assertFails(addDoc(collection(operadorDb, 'vendas'), {
      clienteId: 'cli1', total: 10, itens: [],
    }))
  );

  console.log('\n== vendas: leitura pro caixa (bug real do deploy — caixa/carregar.html mostra histórico) ==');
  await test('caixa PODE ler vendas (histórico do cliente em caixa/carregar.html)', () =>
    assertSucceeds(getDocs(query(collection(caixaDb, 'vendas'), where('clienteId', '==', 'cli1'))))
  );
  await test('recepção NÃO PODE ler vendas (não usa isso em lugar nenhum — menor privilégio)', () =>
    assertFails(getDocs(query(collection(recepcaoDb, 'vendas'), where('clienteId', '==', 'cli1'))))
  );

  console.log('\n== vendas_porta (P0: payload validado no servidor) ==');
  await test('recepção PODE criar venda na porta válida', () =>
    assertSucceeds(addDoc(collection(recepcaoDb, 'vendas_porta'), {
      eventoId: 'ev1', categoriaId: 'cat1', categoriaNome: 'Adulto', preco: 20, presente: true,
    }))
  );
  await test('recepção NÃO PODE criar venda na porta sem preço', () =>
    assertFails(addDoc(collection(recepcaoDb, 'vendas_porta'), {
      eventoId: 'ev1', categoriaId: 'cat1',
    }))
  );

  console.log('\n== usuarios (P0: proteção do super-admin / auto-exclusão) ==');
  await test('admin comum NÃO PODE excluir o doc do super-admin', () =>
    assertFails(deleteDoc(doc(adminDb, 'usuarios', UID_SUPER)))
  );
  await test('admin comum NÃO PODE excluir o próprio doc', () =>
    assertFails(deleteDoc(doc(adminDb, 'usuarios', UID_ADMIN)))
  );
  await test('admin comum NÃO PODE alterar o doc do super-admin', () =>
    assertFails(updateDoc(doc(adminDb, 'usuarios', UID_SUPER), { papel: 'operador' }))
  );
  await test('admin comum PODE excluir outro usuário comum (regressão)', () =>
    assertSucceeds(deleteDoc(doc(adminDb, 'usuarios', UID_OPERADOR)))
  );
  await test('super-admin PODE excluir um admin comum (regressão)', () =>
    assertSucceeds(deleteDoc(doc(superDb, 'usuarios', UID_ADMIN)))
  );

  await test('recepção PODE baixar o estoque da porta e gravar a venda na mesma transação', async () => {
    await testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'eventos', 'evPorta'), {
      nome: 'Evento Porta', status: 'ativo', categoriasIngresso: [{ id: 'cat1', nome: 'Adulto', precoPorta: 25, qtdPorta: 2 }],
    }));
    const evRef = doc(recepcaoDb, 'eventos', 'evPorta');
    const vendaRef = doc(collection(recepcaoDb, 'vendas_porta'));
    const vender = (preco) => runTransaction(recepcaoDb, async (tx) => {
      const [evSnap, vendaSnap] = await Promise.all([tx.get(evRef), tx.get(vendaRef)]);
      if (vendaSnap.exists()) return;
      const [cat] = evSnap.data().categoriasIngresso;
      tx.update(evRef, { categoriasIngresso: [{ ...cat, qtdPorta: cat.qtdPorta - 1 }] });
      tx.set(vendaRef, {
        eventoId: 'evPorta', categoriaId: 'cat1', categoriaNome: 'Adulto', preco, formaPagamento: 'pix',
        nomeConvidado: 'Fulano', presente: true, checkInEm: serverTimestamp(), checkInPor: 'Recepção Teste', criadoEm: serverTimestamp(),
      });
    });
    const estoque = async () => (await getDoc(evRef)).data().categoriasIngresso[0].qtdPorta;

    // Venda recusada pelas rules (preço inválido) não pode baixar o estoque.
    await assertFails(vender(0));
    if (await estoque() !== 2) throw new Error('estoque baixou sem a venda ser gravada');
    // Repetir com o mesmo ID não duplica a venda nem a baixa.
    await assertSucceeds(vender(25));
    await assertSucceeds(vender(25));
    if (await estoque() !== 1) throw new Error('estoque deveria ter baixado exatamente 1');
  });

  console.log('\n== eventos (P0 Fase 4: categoriasIngresso precisa ser lista) ==');
  await test('recepção PODE atualizar categoriasIngresso com uma lista', () =>
    assertSucceeds(updateDoc(doc(recepcaoDb, 'eventos', 'ev1'), {
      categoriasIngresso: [{ id: 'cat1', nome: 'Adulto', precoPorta: 20, qtdPorta: 49 }],
    }))
  );
  await test('recepção NÃO PODE mandar categoriasIngresso que não é lista', () =>
    assertFails(updateDoc(doc(recepcaoDb, 'eventos', 'ev1'), {
      categoriasIngresso: 'nao é uma lista',
    }))
  );

  console.log('\n== convites_antecipados (Fase 4: tipos validados no check-in) ==');
  await test('recepção PODE marcar presença (check-in válido)', () =>
    assertSucceeds(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'conv1'), {
      presente: true, checkInEm: serverTimestamp(), checkInPor: 'Recepção Teste',
    }))
  );
  await test('recepção PODE desfazer presença (check-in nulo)', () =>
    assertSucceeds(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'conv1'), {
      presente: false, checkInEm: null, checkInPor: null,
    }))
  );
  await test('recepção NÃO PODE mandar "presente" que não é booleano', () =>
    assertFails(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'conv1'), {
      presente: 'sim', checkInEm: serverTimestamp(), checkInPor: 'Recepção Teste',
    }))
  );

  await test('recepção PODE preencher nome de convite sem nome (junto do check-in)', () =>
    assertSucceeds(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'convFam2'), {
      nome: 'Maria Silva', presente: true, checkInEm: serverTimestamp(), checkInPor: 'Recepção Teste',
    }))
  );
  await test('recepção NÃO PODE sobrescrever nome já preenchido', () =>
    assertFails(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'conv1'), { nome: 'Outro Nome' }))
  );
  await test('recepção NÃO PODE preencher nome vazio (só espaços)', () =>
    assertFails(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'convFamOrfao'), { nome: '   ' }))
  );
  await test('recepção NÃO PODE alterar categoria junto do nome', () =>
    assertFails(updateDoc(doc(recepcaoDb, 'convites_antecipados', 'convFamOrfao'), { nome: 'Fulano', categoria: 'Adulto' }))
  );

  console.log('\n== familias / convites por família (Fase 5: acesso público por código) ==');
  await test('não logado PODE listar o próprio convite sabendo o familiaId exato', () =>
    assertSucceeds(getDocs(query(collection(semAuthDb, 'convites_antecipados'), where('familiaId', '==', 'fam1abcdefghij1234567890'))))
  );
  await test('não logado NÃO PODE listar convites com familiaId curto/inválido', () =>
    assertFails(getDocs(query(collection(semAuthDb, 'convites_antecipados'), where('familiaId', '==', 'curto'))))
  );
  await test('não logado NÃO PODE listar convites_antecipados sem filtro (sem where)', () =>
    assertFails(getDocs(collection(semAuthDb, 'convites_antecipados')))
  );
  await test('não logado NÃO PODE listar convites_antecipados com range query (sem where de igualdade)', () =>
    assertFails(getDocs(query(collection(semAuthDb, 'convites_antecipados'), where('familiaId', '>=', ''))))
  );
  await test('convite com familiaId orfao (familia inexistente) NAO PODE ser editado', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFamOrfao'), { nome: 'Teste' }))
  );
  await test('convite importado por planilha (familiaId: null) NAO PODE ser editado via posse de familiaId', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFamNull'), { nome: 'Teste' }))
  );
  await test('família PODE preencher nome + situação (pago) do próprio convite', () =>
    assertSucceeds(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano de Tal', situacao: 'pago', pago: true }))
  );
  await test('família PODE marcar convite como "não vendido" sem nome', () =>
    assertSucceeds(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: '', situacao: 'nao_vendido', pago: false }))
  );
  await test('família NÃO PODE salvar sem nome se a situação não for "não vendido"', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: '', situacao: 'reservado', pago: false }))
  );
  await test('família NÃO PODE mandar situação fora do enum permitido', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', situacao: 'cancelado', pago: false }))
  );
  await test('família NÃO PODE mandar pago inconsistente com a situação', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', situacao: 'reservado', pago: true }))
  );
  await test('família NÃO PODE mandar categoria (campo removido em favor de situação)', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', situacao: 'pago', pago: true, categoria: 'Adulto' }))
  );
  await test('família NÃO PODE mudar o número do convite', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', numero: '999' }))
  );
  await test('família NÃO PODE transferir o convite pra outra família', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', familiaId: 'fam2abcdefghij1234567890' }))
  );
  await test('família NÃO PODE marcar presença/check-in', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam1'), { nome: 'Fulano', presente: true }))
  );
  await test('família inativa NÃO PODE editar convite', () =>
    assertFails(updateDoc(doc(semAuthDb, 'convites_antecipados', 'convFam2'), { nome: 'Yuki' }))
  );
  await test('não logado NÃO PODE criar convite novo', () =>
    assertFails(addDoc(collection(semAuthDb, 'convites_antecipados'), {
      eventoId: 'ev1', familiaId: 'fam1abcdefghij1234567890', familia: 'Silva',
      numero: '099', nome: 'Invasor', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    }))
  );
  await test('não logado NÃO PODE listar todas as famílias (enumeração bloqueada)', () =>
    assertFails(getDocs(collection(semAuthDb, 'familias')))
  );
  await test('não logado PODE ler o próprio doc de família por ID (validar código no portal)', () =>
    assertSucceeds(getDoc(doc(semAuthDb, 'familias', 'fam1abcdefghij1234567890')))
  );
  await test('não logado NÃO PODE criar família nova', () =>
    assertFails(setDoc(doc(semAuthDb, 'familias', 'fam3xxxxxxxxxxxxxxxxxxxx'), { nome: 'Invasora', ativo: true }))
  );
  await test('admin AINDA PODE criar convite pra família (regressão)', () =>
    assertSucceeds(addDoc(collection(superDb, 'convites_antecipados'), {
      eventoId: 'ev1', familiaId: 'fam1abcdefghij1234567890', familia: 'Silva',
      numero: '020', nome: '', categoria: '', pago: true, presente: false, checkInEm: null, checkInPor: null,
    }))
  );
  await test('admin AINDA PODE editar qualquer campo do convite (regressão)', () =>
    assertSucceeds(updateDoc(doc(superDb, 'convites_antecipados', 'convFam1'), { familia: 'Silva Editado' }))
  );

  console.log('\n== migração pra custom claims (papel vem do token, não mais de get(/usuarios/uid)) ==');
  // UID sem NENHUM doc em /usuarios — se as rules ainda dependessem de
  // get(/usuarios/uid), isso teria que falhar mesmo com o claim certo.
  // Passar aqui prova que o get() foi mesmo removido do caminho quente.
  const semDocDb = testEnv.authenticatedContext('semdoc1', { email: 'semdoc@teste.com', papel: 'admin', ativo: true }).firestore();
  await test('token com claim admin=true PASSA mesmo sem doc em /usuarios (prova que não depende mais de get())', () =>
    assertSucceeds(getDoc(doc(semDocDb, 'produtos', 'prod1')))
  );

  // Doc em /usuarios diz admin, mas o token não tem o claim (ex: claim
  // ainda não sincronizado pela Cloud Function) — precisa continuar
  // bloqueado, porque quem manda agora é o token, não o Firestore.
  const semClaimDb = testEnv.authenticatedContext(UID_ADMIN, { email: 'admin@teste.com' }).firestore();
  await test('usuário com doc admin no Firestore mas SEM claim no token NÃO PODE ler produtos', () =>
    assertFails(getDoc(doc(semClaimDb, 'produtos', 'prod1')))
  );

  // Claim de papel presente mas ativo:false — precisa continuar bloqueado.
  const inativoDb = testEnv.authenticatedContext('inativo1', { email: 'inativo@teste.com', papel: 'operador', ativo: false }).firestore();
  await test('token com papel válido mas ativo=false NÃO PODE ler produtos', () =>
    assertFails(getDoc(doc(inativoDb, 'produtos', 'prod1')))
  );

  console.log('\n== sanidade (usuário não logado) ==');
  await test('usuário não logado NÃO PODE ler produtos', () =>
    assertFails(getDoc(doc(semAuthDb, 'produtos', 'prod1')))
  );

  await testEnv.cleanup();

  const falhas = results.filter(r => !r.ok);
  console.log(`\n${results.length - falhas.length}/${results.length} testes passaram.`);
  if (falhas.length > 0) {
    console.log('\nFalharam:');
    falhas.forEach(f => console.log(`  - ${f.name}: ${f.err.message.split('\n')[0]}`));
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('Erro ao rodar os testes:', err);
  process.exitCode = 1;
});
