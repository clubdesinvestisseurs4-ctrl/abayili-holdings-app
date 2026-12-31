// Annual balance sheet ("bilan") of each company and of the Abayili Holdings group.
//
// Pure functions, no React, no API: tested with `npm test` (tests/bilan.test.mjs).
//
// The ledger is single-entry (revenue / expense transactions per entity), so every
// transaction is first classified. Only "produit" and "charge" are performance; every
// other kind moves capital and must never appear in a result:
//   - apport            revenue "Apport Capital": capital received (from the owner, from
//                       Abayili Investissement or from a partner);
//   - retrait_capital   expense "Apport Capital": capital given back;
//   - envoi_groupe      Abayili Investissement's expense "Charges Financières Apport
//                       Capital": money sent to a department or a group company
//                       (internal transfer, confirmed by the owner on 2026-12-31);
//   - retrait_reserves  "Charges Financières RESERVES" on a cash entity: money moved to the
//                       reserves (Wave vaults). Until 2026 the vaults were outside the app and
//                       the money left the group; from 2027 they are the "réserve"
//                       departments of Abayili Investissement, so the transfer is internal
//                       (the department records the same amount as "Apport Capital");
//   - achat_actif       "Charges Financières RESERVES" on a "placé" entity: an asset bought
//                       with capital already counted (crypto...), neutral for its value;
//   - dividende_verse   "Dividendes versés": profit handed to Abayili Investissement. Not a
//                       charge of the payer (a distribution); eliminated in the group;
//   - dividende_recu    "Dividendes reçus": income of Abayili Investissement on its own,
//                       eliminated in the group (the payer's profit is already counted);
//   - prelevement       "Prélèvements personnels": money paid to the owner for his own
//                       living costs (food, care...). Recorded as "Donations" until 2026; it
//                       leaves the group like a withdrawal, it is not a charge;
//   - report            "Report à nouveau": cash carried from a year kept outside the app,
//                       part of the opening position, not of the year's result.
//
// Three kinds of entity (`liquidity`): "cash" (money available), "réserve" (money kept
// aside in the vaults: same ledger as cash, shown apart) and "placé" (invested).
//
// Value of an entity at a date: cash and réserve entities = cumulated revenue - expense; "placé"
// entities = net capital + performance (same as the dashboards); the FCP uses its manual
// valuations (latest of each fund) when there are some. By construction:
//   value(end) - value(start) = result + apports - retraits     (checked by the tests)

export const CAPITAL_CATEGORY = 'Apport Capital';
export const GROUP_TRANSFER_CATEGORY = 'Charges Financières Apport Capital';
export const RESERVES_CATEGORY = 'Charges Financières RESERVES';
export const DIVIDEND_PAID_CATEGORY = 'Dividendes versés';
export const DIVIDEND_RECEIVED_CATEGORY = 'Dividendes reçus';
export const CARRIED_FORWARD_CATEGORY = 'Report à nouveau';
export const PERSONAL_DRAWING_CATEGORY = 'Prélèvements personnels';

export function classify(tx, entity) {
  const isPlacement = (entity.liquidity || 'cash') === 'placé';
  if (tx.type === 'revenue') {
    if (tx.category === CAPITAL_CATEGORY) return 'apport';
    if (tx.category === DIVIDEND_RECEIVED_CATEGORY) return 'dividende_recu';
    if (tx.category === CARRIED_FORWARD_CATEGORY) return 'report';
    return 'produit';
  }
  if (tx.category === CAPITAL_CATEGORY) return 'retrait_capital';
  if (tx.category === DIVIDEND_PAID_CATEGORY) return 'dividende_verse';
  if (tx.category === PERSONAL_DRAWING_CATEGORY) return 'prelevement';
  if (tx.category === GROUP_TRANSFER_CATEGORY) return 'envoi_groupe';
  if (tx.category === RESERVES_CATEGORY) return isPlacement ? 'achat_actif' : 'retrait_reserves';
  return 'charge';
}

const amountOf = (tx) => Number(tx.amount) || 0;
const yearEnd = (year) => `${year}-12-31`;

export function isCounted(tx) {
  return tx.status === 'validated' && typeof tx.date === 'string' && tx.date.length >= 10;
}

// Ledger value of an entity at the end of `date` (inclusive).
function ledgerValue(entity, txs, date) {
  let value = 0;
  for (const tx of txs) {
    if (tx.date.slice(0, 10) > date) continue;
    const kind = classify(tx, entity);
    if (kind === 'achat_actif') continue; // capital turned into an asset: value unchanged
    value += tx.type === 'revenue' ? amountOf(tx) : -amountOf(tx);
  }
  return value;
}

// FCP-like entities: sum of the latest valuation of each fund at `date`, or null when none.
function valuationValue(valuations, date) {
  const latest = {};
  for (const v of valuations || []) {
    const d = (v.date || '').slice(0, 10);
    if (!d || d > date) continue;
    const fund = v.fundLabel || 'Général';
    if (!latest[fund] || d > latest[fund].date) latest[fund] = { date: d, value: Number(v.value) || 0 };
  }
  const funds = Object.values(latest);
  return funds.length ? funds.reduce((s, f) => s + f.value, 0) : null;
}

export function valueAt(entity, txs, valuations, date) {
  const counted = txs.filter(isCounted);
  if (entity.usesValuations) {
    const v = valuationValue(valuations, date);
    if (v !== null) return v;
  }
  return ledgerValue(entity, counted, date);
}

// One entity, one year, at 100% (ownership is applied by the group consolidation only).
export function entityYear(entity, txs, valuations, year) {
  const counted = txs.filter(isCounted);
  const inYear = counted.filter(tx => tx.date.slice(0, 4) === String(year));
  const sums = { produit: 0, charge: 0, apport: 0, retrait_capital: 0, envoi_groupe: 0, retrait_reserves: 0,
    achat_actif: 0, dividende_verse: 0, dividende_recu: 0, report: 0, prelevement: 0 };
  const byCategory = {};
  for (const tx of inYear) {
    const kind = classify(tx, entity);
    sums[kind] += amountOf(tx);
    if (kind === 'produit' || kind === 'charge' || kind === 'dividende_recu') {
      const key = `${kind === 'charge' ? 'charge' : 'produit'}:${tx.category || 'Sans catégorie'}`;
      byCategory[key] = (byCategory[key] || 0) + amountOf(tx);
    }
  }
  const valeurDebut = valueAt(entity, counted, valuations, yearEnd(year - 1));
  const valeurFin = valueAt(entity, counted, valuations, yearEnd(year));
  const retraits = sums.retrait_capital + sums.envoi_groupe + sums.retrait_reserves + sums.dividende_verse + sums.prelevement;
  const produits = sums.produit + sums.dividende_recu;
  const resultatComptable = produits - sums.charge;
  // With valuations, the result is what the value did beyond the capital moved in or out:
  // it includes the latent gain of the funds, which the ledger does not see.
  const resultat = entity.usesValuations && valuationValue(valuations, yearEnd(year)) !== null
    ? valeurFin - valeurDebut - sums.report - sums.apport + retraits
    : resultatComptable;
  const pending = txs.filter(tx => tx.status !== 'validated' && (tx.date || '').slice(0, 4) === String(year)).length;
  return {
    id: entity.id, name: entity.name, liquidity: entity.liquidity || 'cash',
    ownershipPct: entity.ownershipPct ?? 1,
    produits, charges: sums.charge, resultat, resultatComptable,
    apports: sums.apport, retraitsCapital: sums.retrait_capital, envoisGroupe: sums.envoi_groupe,
    retraitsReserves: sums.retrait_reserves, achatsActifs: sums.achat_actif,
    dividendesVerses: sums.dividende_verse, dividendesRecus: sums.dividende_recu, report: sums.report,
    prelevements: sums.prelevement,
    valeurDebut, valeurFin,
    tresorerieFin: (entity.liquidity || 'cash') === 'cash' ? valeurFin : 0,
    reserveFin: entity.liquidity === 'réserve' ? valeurFin : 0, versesReserves: 0,
    placeFin: (entity.liquidity || 'cash') === 'placé' ? valeurFin : 0,
    transactions: inYear.length, pending,
    categories: Object.entries(byCategory).map(([key, amount]) => {
      const [kind, ...name] = key.split(':');
      return { kind, category: name.join(':'), amount };
    }).sort((a, b) => b.amount - a.amount),
  };
}

const SUMMED = ['produits', 'charges', 'resultat', 'apports', 'retraitsCapital', 'envoisGroupe',
  'retraitsReserves', 'achatsActifs', 'dividendesVerses', 'dividendesRecus', 'report', 'prelevements',
  'valeurDebut', 'valeurFin', 'tresorerieFin', 'reserveFin', 'placeFin', 'versesReserves', 'transactions', 'pending'];

// Sum of rows, each weighted by its ownership share (counts are not weighted).
export function sumRows(rows, { weighted = true } = {}) {
  const total = Object.fromEntries(SUMMED.map(k => [k, 0]));
  for (const r of rows) {
    const pct = weighted ? (r.ownershipPct ?? 1) : 1;
    for (const k of SUMMED) total[k] += (k === 'transactions' || k === 'pending') ? r[k] : r[k] * pct;
  }
  return total;
}

// The group: every company (a parent with departments is a company whose figures are the
// sum of its own ledger and its departments'), at its ownership share.
// `data` = { [entityId]: { txs, valuations } }.
export function groupYear(companies, data, year) {
  const all = Object.values(companies);
  const rowOf = (c) => entityYear(c, data[c.id]?.txs || [], data[c.id]?.valuations || [], year);
  const societes = all.filter(c => !c.parentId).map(c => {
    const own = rowOf(c);
    const departements = all.filter(d => d.parentId === c.id).map(rowOf);
    if (!departements.length) return { ...own, departements: [] };
    const sub = sumRows([{ ...own, ownershipPct: 1 }, ...departements.map(d => ({ ...d, ownershipPct: 1 }))]);
    // Money put in a reserve department is a transfer inside the company, not a withdrawal:
    // the parent's "Charges Financières RESERVES" and the department's "Apport Capital"
    // cancel out (both are removed, the value and the control are unchanged).
    const versesReserves = Math.min(sub.retraitsReserves,
      departements.filter(d => d.liquidity === 'réserve').reduce((s, d) => s + d.apports, 0));
    sub.retraitsReserves -= versesReserves;
    sub.apports -= versesReserves;
    sub.versesReserves = versesReserves;
    return { ...own, ...sub, ownershipPct: own.ownershipPct, propre: own, departements };
  });
  const groupe = sumRows(societes);
  // Dividends move profit from a group company to Abayili Investissement: the payer's profit
  // is already in the group result, so the receiver's dividend income is removed (and the
  // payer's distribution, which only moved cash inside the group).
  const dividendesInternes = groupe.dividendesRecus;
  groupe.produits -= dividendesInternes;
  groupe.resultat -= dividendesInternes;
  groupe.dividendesRecus = 0;
  groupe.dividendesVerses -= societes.reduce((s, r) => s + r.dividendesVerses * (r.ownershipPct ?? 1), 0);
  // Capital moved between group entities cancels out when both sides are recorded. What is
  // left is capital that came in from outside (the owner, a partner) or went out of the
  // group (the owner's reserves): it must equal value change minus result.
  groupe.capitalNetExterne = groupe.apports + groupe.report - groupe.retraitsCapital - groupe.envoisGroupe - groupe.retraitsReserves - groupe.dividendesVerses - groupe.prelevements;
  const ecart = groupe.valeurFin - groupe.valeurDebut - groupe.resultat - groupe.capitalNetExterne;
  return { year, societes, groupe, dividendesInternes, controle: { ecart } };
}

// Years with at least one counted transaction or valuation.
export function availableYears(data) {
  const years = new Set();
  for (const { txs = [], valuations = [] } of Object.values(data)) {
    txs.filter(isCounted).forEach(tx => years.add(Number(tx.date.slice(0, 4))));
    valuations.forEach(v => v.date && years.add(Number(v.date.slice(0, 4))));
  }
  return [...years].filter(Boolean).sort((a, b) => a - b);
}

const fcfa = (v) => `${Math.round(v).toLocaleString('fr-FR')} FCFA`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${Math.round(Math.abs(v)).toLocaleString('fr-FR')} FCFA`;

// Plain-language reading of the year, from fixed rules (no AI): what happened, who
// contributed, what to watch. Each item: { tone: 'positive'|'negative'|'neutral'|'warning', text }.
export function interpret(current, previous, { today } = {}) {
  const g = current.groupe;
  const out = [];
  const inProgress = today && String(current.year) === today.slice(0, 4);
  if (inProgress) out.push({ tone: 'warning', text: `Exercice ${current.year} en cours : chiffres provisoires au ${today.split('-').reverse().join('/')}.` });

  if (g.transactions === 0) {
    out.push({ tone: 'neutral', text: `Aucune transaction validée en ${current.year}.` });
    return out;
  }

  const marge = g.produits > 0 ? (g.resultat / g.produits) * 100 : null;
  out.push({
    tone: g.resultat >= 0 ? 'positive' : 'negative',
    text: `Le groupe termine ${current.year} avec un résultat de ${signed(g.resultat)} : ${fcfa(g.produits)} de produits pour ${fcfa(g.charges)} de charges`
      + (marge !== null ? `, soit une marge de ${marge.toFixed(1)} %.` : '.'),
  });

  // A comparison only means something when the previous year covers the same companies
  // (2025 is only in the app for the departments, the rest was kept in Excel).
  const tracked = (y) => y.societes.filter(r => r.transactions > 0).length;
  if (previous && previous.groupe.transactions > 0 && tracked(previous) >= tracked(current)) {
    const p = previous.groupe.resultat;
    const delta = g.resultat - p;
    const pct = p !== 0 ? (delta / Math.abs(p)) * 100 : null;
    out.push({
      tone: delta >= 0 ? 'positive' : 'negative',
      text: `Par rapport à ${previous.year} (${signed(p)}), le résultat ${delta >= 0 ? 'progresse' : 'recule'} de ${fcfa(Math.abs(delta))}`
        + (pct !== null ? ` (${delta >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)} %).` : '.'),
    });
    if (previous.groupe.charges > 0) {
      const c = ((g.charges - previous.groupe.charges) / previous.groupe.charges) * 100;
      if (Math.abs(c) >= 20) out.push({ tone: c > 0 ? 'warning' : 'positive', text: `Les charges ${c > 0 ? 'augmentent' : 'baissent'} de ${Math.abs(c).toFixed(0)} % sur un an.` });
    }
  } else if (previous && previous.groupe.transactions > 0) {
    out.push({ tone: 'neutral', text: `Pas de comparaison avec ${previous.year} : cette année-là, l'application ne suit que ${tracked(previous)} société(s) sur ${tracked(current)}.` });
  }

  // Contribution to the group: own result without the dividends received from the others.
  const share = (r) => (r.resultat - r.dividendesRecus) * (r.ownershipPct ?? 1);
  const active = current.societes.filter(r => r.transactions > 0 || r.valeurFin !== 0);
  const sorted = [...active].sort((a, b) => share(b) - share(a));
  if (sorted.length > 1) {
    const best = sorted[0];
    if (share(best) > 0) {
      const ratio = g.resultat > 0 ? share(best) / g.resultat : 0;
      const part = ratio > 1 ? ' : plus que le résultat du groupe, car d\'autres sociétés sont en perte'
        : ratio > 0 ? ` (${(ratio * 100).toFixed(0)} % du résultat du groupe)` : '';
      out.push({ tone: 'positive', text: `${best.name} est le premier contributeur avec ${signed(share(best))}${part}.` });
    }
  }
  const losses = sorted.filter(r => share(r) < 0);
  if (losses.length) {
    out.push({ tone: 'negative', text: `En perte sur l'année : ${losses.map(r => `${r.name} (${signed(share(r))})`).join(', ')}.` });
  }

  const postes = {};
  for (const r of current.societes) {
    for (const row of [r.propre || r, ...r.departements]) {
      for (const c of row.categories) if (c.kind === 'charge') postes[c.category] = (postes[c.category] || 0) + c.amount * (r.ownershipPct ?? 1);
    }
  }
  const topPostes = Object.entries(postes).sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, v]) => v > 0);
  if (topPostes.length && g.charges > 0) {
    out.push({
      tone: 'neutral',
      text: `Principaux postes de charges : ${topPostes.map(([n, v]) => `${n} ${fcfa(v)} (${((v / g.charges) * 100).toFixed(0)} %)`).join(', ')}.`,
    });
  }

  const actif = g.valeurFin;
  if (actif > 0) {
    const liquide = (g.tresorerieFin / actif) * 100;
    const reserve = ((g.reserveFin || 0) / actif) * 100;
    const place = 100 - liquide - reserve;
    const parts = [`${liquide.toFixed(0)} % en trésorerie disponible`];
    if (g.reserveFin) parts.push(`${reserve.toFixed(0)} % en réserves (${fcfa(g.reserveFin)})`);
    if (Math.round(place)) parts.push(`${place.toFixed(0)} % placé (cryptos, fonds, paris)`);
    out.push({
      tone: liquide + reserve < 20 ? 'warning' : 'neutral',
      text: `Au 31/12, le patrimoine du groupe vaut ${fcfa(actif)} : ${parts.join(', ')}`
        + (liquide + reserve < 20 ? ' : peu de liquidités en cas d\'imprévu.' : '.'),
    });
  }
  const variation = g.valeurFin - g.valeurDebut;
  const capitalNet = g.capitalNetExterne;
  out.push({
    tone: 'neutral',
    text: `Le patrimoine a varié de ${signed(variation)} sur l'année : ${signed(g.resultat)} de résultat et ${signed(capitalNet)} de mouvements de capital`
      + (g.retraitsReserves || g.prelevements
        ? `, dont ${[g.prelevements ? `${fcfa(g.prelevements)} de prélèvements pour toi` : '', g.retraitsReserves ? `${fcfa(g.retraitsReserves)} sortis vers des réserves hors de l'application` : ''].filter(Boolean).join(' et ')}.`
        : '.'),
  });
  if (g.versesReserves) out.push({ tone: 'neutral', text: `${fcfa(g.versesReserves)} ont été mis dans les réserves du groupe (Imprévus, Caution) : ils restent dans le patrimoine.` });

  const placement = current.societes.flatMap(r => r.departements.length ? r.departements : []).filter(d => d.liquidity === 'placé');
  const capitalPlace = placement.reduce((s, d) => s + d.valeurDebut + d.apports - d.retraitsCapital, 0);
  const resultatPlace = placement.reduce((s, d) => s + d.resultat, 0);
  if (capitalPlace > 0) {
    out.push({
      tone: resultatPlace >= 0 ? 'positive' : 'negative',
      text: `Les placements d'Abayili Investissement (Réseau Cryptos, FCP, RTA, RPP) rapportent ${signed(resultatPlace)}, soit ${((resultatPlace / capitalPlace) * 100).toFixed(1)} % du capital engagé (${fcfa(capitalPlace)}).`,
    });
  }

  if (current.dividendesInternes > 0) {
    out.push({ tone: 'neutral', text: `Les sociétés ont versé ${fcfa(current.dividendesInternes)} de dividendes à Abayili Investissement. Ils comptent dans le résultat d'Investissement, mais pas deux fois dans celui du groupe.` });
  }
  if (g.pending > 0) {
    out.push({ tone: 'warning', text: `${g.pending} transaction(s) de ${current.year} ne sont pas encore validées : elles ne sont pas comptées ici.` });
  }
  return out;
}
