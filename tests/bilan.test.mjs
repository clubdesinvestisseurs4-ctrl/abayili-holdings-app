import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, entityYear, groupYear, interpret, availableYears } from '../src/finance/bilan.mjs';

const C = {
  inv: { id: 'inv', name: 'Investissement', liquidity: 'cash' },
  dep: { id: 'dep', parentId: 'inv', name: 'Département', liquidity: 'placé' },
  fcp: { id: 'fcp', parentId: 'inv', name: 'FCP', liquidity: 'placé', usesValuations: true },
  filiale: { id: 'filiale', name: 'Filiale', liquidity: 'cash' },
  jv: { id: 'jv', name: 'Coentreprise', liquidity: 'cash', ownershipPct: 0.5 },
};
let n = 0;
const tx = (companyId, type, category, amount, date, status = 'validated') => ({ id: String(++n), companyId, type, category, amount, date, status });

function ledger() {
  return [
    tx('inv', 'revenue', 'Report à nouveau', 100000, '2026-01-03'),
    tx('inv', 'revenue', 'Apport Capital', 50000, '2026-02-01'),          // from the owner
    tx('inv', 'revenue', 'Commissions', 30000, '2026-03-01'),
    tx('inv', 'expense', 'Charges Fixes', 20000, '2026-03-05'),
    tx('inv', 'expense', 'Charges Financières Apport Capital', 40000, '2026-04-01'), // to filiale
    tx('filiale', 'revenue', 'Apport Capital', 40000, '2026-04-01'),
    tx('inv', 'expense', 'Charges Financières Apport Capital', 10000, '2026-04-02'), // 50% of the JV's capital
    tx('jv', 'revenue', 'Apport Capital', 20000, '2026-04-02'),
    tx('jv', 'expense', 'Charges Variables', 6000, '2026-05-01'),
    tx('filiale', 'revenue', 'Contrats de Développement', 90000, '2026-05-10'),
    tx('filiale', 'expense', 'Charges Variables', 30000, '2026-05-12'),
    tx('filiale', 'expense', 'Dividendes versés', 25000, '2026-06-01'),
    tx('inv', 'revenue', 'Dividendes reçus', 25000, '2026-06-01'),
    tx('inv', 'expense', 'Charges Financières RESERVES', 15000, '2026-07-01'), // to the owner's reserves
    tx('inv', 'expense', 'Prélèvements personnels', 7000, '2026-07-02'),     // the owner's food, care
    tx('inv', 'expense', 'Apport Capital', 12000, '2026-08-01'),              // to the department
    tx('dep', 'revenue', 'Apport Capital', 12000, '2026-08-01'),
    tx('dep', 'expense', 'Charges Financières RESERVES', 11000, '2026-08-02'), // buys crypto
    tx('dep', 'revenue', 'Produits Financiers', 3000, '2026-09-01'),
    tx('dep', 'expense', 'Charges Financières', 1000, '2026-09-02'),
    tx('inv', 'revenue', 'Commissions', 999, '2026-09-03', 'pending'),
    tx('dep', 'revenue', 'Apport Capital', 5000, '2025-12-01'),
    tx('fcp', 'revenue', 'Apport Capital', 8000, '2026-02-10'),
  ];
}
const data = (txs, valuations = {}) => Object.fromEntries(Object.keys(C).map(id => [id, { txs: txs.filter(t => t.companyId === id), valuations: valuations[id] || [] }]));

test('classification of the categories', () => {
  assert.equal(classify({ type: 'revenue', category: 'Apport Capital' }, C.inv), 'apport');
  assert.equal(classify({ type: 'expense', category: 'Charges Financières RESERVES' }, C.inv), 'retrait_reserves');
  assert.equal(classify({ type: 'expense', category: 'Charges Financières RESERVES' }, C.dep), 'achat_actif');
  assert.equal(classify({ type: 'expense', category: 'Charges Financières Apport Capital' }, C.inv), 'envoi_groupe');
  assert.equal(classify({ type: 'expense', category: 'Dividendes versés' }, C.filiale), 'dividende_verse');
  assert.equal(classify({ type: 'revenue', category: 'Dividendes reçus' }, C.inv), 'dividende_recu');
  assert.equal(classify({ type: 'revenue', category: 'Report à nouveau' }, C.inv), 'report');
  assert.equal(classify({ type: 'expense', category: 'Prélèvements personnels' }, C.inv), 'prelevement');
  assert.equal(classify({ type: 'expense', category: 'Charges Fixes' }, C.inv), 'charge');
});

test('capital movements never enter the result of an entity', () => {
  const inv = entityYear(C.inv, ledger().filter(t => t.companyId === 'inv'), [], 2026);
  assert.equal(inv.produits, 30000 + 25000);
  assert.equal(inv.charges, 20000, 'personal drawings are not a charge');
  assert.equal(inv.prelevements, 7000);
  assert.equal(inv.resultat, 35000);
  assert.equal(inv.report, 100000);
  assert.equal(inv.pending, 1);
  const filiale = entityYear(C.filiale, ledger().filter(t => t.companyId === 'filiale'), [], 2026);
  assert.equal(filiale.resultat, 60000, 'a dividend paid is a distribution, not a charge');
  assert.equal(filiale.valeurFin, 40000 + 60000 - 25000);
  const dep = entityYear(C.dep, ledger().filter(t => t.companyId === 'dep'), [], 2026);
  assert.equal(dep.resultat, 2000, 'buying crypto with capital is not a loss');
  assert.equal(dep.valeurDebut, 5000);
  assert.equal(dep.valeurFin, 5000 + 12000 + 2000);
});

test('value change = result + capital moved, for every entity', () => {
  for (const c of Object.values(C)) {
    const r = entityYear(c, ledger().filter(t => t.companyId === c.id), [], 2026);
    const capital = r.report + r.apports - r.retraitsCapital - r.envoisGroupe - r.retraitsReserves - r.dividendesVerses - r.prelevements;
    assert.equal(r.valeurFin - r.valeurDebut, r.resultat + capital, c.id);
  }
});

test('the group sums the companies, removes internal dividends and balances', () => {
  const g = groupYear(C, data(ledger()), 2026);
  const inv = g.societes.find(s => s.id === 'inv');
  assert.equal(inv.departements.length, 2, 'departments are inside their company');
  assert.equal(inv.resultat, 35000 + 2000);
  const jv = g.societes.find(s => s.id === 'jv');
  assert.equal(jv.resultat, -6000, 'company figures stay at 100%');
  // Group: Investissement 35 000 + department 2 000 + filiale 60 000 + 50% of -6 000,
  // minus the 25 000 dividend already counted in the filiale's result.
  assert.equal(g.groupe.resultat, 35000 + 2000 + 60000 - 3000 - 25000);
  assert.equal(g.dividendesInternes, 25000);
  assert.equal(Math.round(g.controle.ecart), 0);
  // External capital: report 100 000 + the owner's 50 000 + the FCP's 8 000 (no internal
  // counterpart) - 15 000 to the reserves. Internal pairs cancel: 40 000 to the filiale,
  // 12 000 to the department, and 10 000 for the JV against 50% of its 20 000.
  assert.equal(g.groupe.capitalNetExterne, 100000 + 50000 + 8000 - 15000 - 7000);
});

test('an FCP is valued from the latest valuation of each fund', () => {
  const valuations = { fcp: [
    { date: '2026-03-01', value: 8100, fundLabel: 'A' },
    { date: '2026-10-01', value: 5200, fundLabel: 'A' },
    { date: '2026-10-01', value: 3300, fundLabel: 'B' },
    { date: '2027-01-15', value: 99999, fundLabel: 'A' },
  ] };
  const r = entityYear(C.fcp, ledger().filter(t => t.companyId === 'fcp'), valuations.fcp, 2026);
  assert.equal(r.valeurFin, 8500, 'a valuation after the year end is ignored');
  assert.equal(r.resultat, 8500 - 0 - 8000, 'latent gain beyond the capital put in');
  const g = groupYear(C, data(ledger(), valuations), 2026);
  assert.equal(Math.round(g.controle.ecart), 0);
});

test('years and plain-language reading', () => {
  assert.deepEqual(availableYears(data(ledger())), [2025, 2026]);
  const g = groupYear(C, data(ledger()), 2026);
  const items = interpret(g, groupYear(C, data(ledger()), 2025), { today: '2026-12-31' });
  const text = items.map(i => i.text).join('\n');
  assert.match(text, /en cours/);
  assert.match(text, /résultat de \+69\s000 FCFA/);
  assert.match(text, /Pas de comparaison avec 2025/);
  assert.match(text, /prélèvements pour toi/);
  assert.match(text, /En perte sur l'année : Coentreprise/);
  assert.match(text, /dividendes à Abayili Investissement/);
  assert.match(text, /1 transaction\(s\) de 2026 ne sont pas encore validées/);
  const empty = interpret(groupYear(C, data([]), 2024), null, {});
  assert.equal(empty[0].text, 'Aucune transaction validée en 2024.');
});

test('reserve departments: filling a vault stays in the group', () => {
  const companies = {
    inv: { id: 'inv', name: 'Investissement', liquidity: 'cash' },
    res: { id: 'res', name: 'Réserve Caution', parentId: 'inv', liquidity: 'réserve' },
  };
  const tx = (date, type, category, amount) => ({ date, type, category, amount, status: 'validated' });
  const data = {
    inv: { txs: [tx('2027-01-05', 'revenue', 'Commissions', 100000), tx('2027-01-10', 'expense', 'Charges Financières RESERVES', 30000),
      tx('2027-02-01', 'expense', 'Charges Financières RESERVES', 5000)] },
    res: { txs: [tx('2027-01-01', 'revenue', 'Report à nouveau', 159500), tx('2027-01-10', 'revenue', 'Apport Capital', 30000),
      tx('2027-03-01', 'expense', 'Prélèvements personnels', 2000)] },
  };
  const y = groupYear(companies, data, 2027);
  const g = y.groupe;
  assert.equal(g.resultat, 100000);
  assert.equal(g.versesReserves, 30000);
  assert.equal(g.retraitsReserves, 5000); // the second transfer has no counterpart: it left the group
  assert.equal(g.apports, 0);
  assert.equal(g.reserveFin, 187500);
  assert.equal(g.tresorerieFin, 65000);
  assert.equal(g.valeurFin, 252500);
  assert.equal(y.controle.ecart, 0);
  const text = interpret(y, null, {}).map(i => i.text).join('\n');
  assert.match(text, /en réserves/);
  assert.match(text, /mis dans les réserves du groupe/);
});
