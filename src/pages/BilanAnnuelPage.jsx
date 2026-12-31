// Bilan annuel : the year of each company and of the Abayili Holdings group, with a
// plain-language reading. All the arithmetic is in src/finance/bilan.mjs (tested).
import { useEffect, useMemo, useState } from 'react';
import { TransactionAPI, ValuationAPI } from '../services/api';
import { groupYear, interpret, availableYears } from '../finance/bilan.mjs';

const fmt = (v) => `${Math.round(v).toLocaleString('fr-FR')} FCFA`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${Math.round(Math.abs(v)).toLocaleString('fr-FR')}`;
const tint = (v) => (v > 0 ? 'text-emerald-400' : v < 0 ? 'text-red-400' : 'text-neutral-400');
const TONE_DOT = { positive: 'bg-emerald-400', negative: 'bg-red-400', warning: 'bg-amber-400', neutral: 'bg-neutral-500' };
const todayIso = () => new Date().toISOString().slice(0, 10);
const capitalOf = (r) => r.report + r.apports - r.retraitsCapital - r.envoisGroupe - r.retraitsReserves - r.dividendesVerses - r.prelevements;

function Row({ r, indent = false, strong = false }) {
  return (
    <tr className={`border-b border-neutral-800/30 ${strong ? 'bg-neutral-800/30' : ''}`}>
      <td className={`px-4 py-3 text-sm ${indent ? 'pl-10 text-neutral-400' : 'text-white'} ${strong ? 'font-medium' : ''}`}>
        {r.name}
        {r.ownershipPct < 1 && !strong && <span className="ml-2 text-[10px] text-neutral-500">détenue à {Math.round(r.ownershipPct * 100)} %</span>}
      </td>
      <td className="px-4 py-3 text-sm text-right text-neutral-300">{Math.round(r.produits).toLocaleString('fr-FR')}</td>
      <td className="px-4 py-3 text-sm text-right text-neutral-300">{Math.round(r.charges).toLocaleString('fr-FR')}</td>
      <td className={`px-4 py-3 text-sm text-right font-medium ${tint(r.resultat)}`}>{signed(r.resultat)}</td>
      <td className="px-4 py-3 text-sm text-right text-neutral-400">{Math.round(r.valeurDebut + r.report).toLocaleString('fr-FR')}</td>
      <td className="px-4 py-3 text-sm text-right text-neutral-400">{signed(capitalOf(r) - r.report)}</td>
      <td className="px-4 py-3 text-sm text-right text-white">{Math.round(r.valeurFin).toLocaleString('fr-FR')}</td>
    </tr>
  );
}

function CompanyDetail({ r }) {
  const lines = [r.propre || r, ...r.departements];
  const produits = {}; const charges = {};
  for (const l of lines) for (const c of l.categories) (c.kind === 'charge' ? charges : produits)[c.category] = ((c.kind === 'charge' ? charges : produits)[c.category] || 0) + c.amount;
  const list = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
  const mouvements = [
    ['Report à nouveau (année précédente)', r.report],
    ['Apports de capital reçus', r.apports],
    ['Capital rendu ou transféré', -r.retraitsCapital],
    ['Envois aux sociétés du groupe', -r.envoisGroupe],
    ['Prélèvements personnels', -r.prelevements],
    ['Retraits vers tes réserves', -r.retraitsReserves],
    ['Mis dans les réserves du groupe', r.versesReserves ? -r.versesReserves : 0],
    ['Dividendes versés', -r.dividendesVerses],
  ].filter(([, v]) => v);
  return (
    <details className="bg-neutral-900/50 rounded-2xl border border-neutral-800/50">
      <summary className="cursor-pointer px-6 py-4 flex items-center justify-between text-sm">
        <span className="text-white">{r.name}</span>
        <span className={tint(r.resultat)}>{signed(r.resultat)} FCFA</span>
      </summary>
      <div className="px-6 pb-6 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
        <div>
          <p className="text-neutral-500 uppercase tracking-wider mb-2">Produits</p>
          {list(produits).map(([k, v]) => <p key={k} className="flex justify-between text-neutral-300 py-0.5"><span>{k}</span><span>{Math.round(v).toLocaleString('fr-FR')}</span></p>)}
          {!Object.keys(produits).length && <p className="text-neutral-600">Aucun</p>}
          <p className="flex justify-between text-white border-t border-neutral-800 mt-2 pt-2"><span>Total</span><span>{fmt(r.produits)}</span></p>
        </div>
        <div>
          <p className="text-neutral-500 uppercase tracking-wider mb-2">Charges</p>
          {list(charges).map(([k, v]) => <p key={k} className="flex justify-between text-neutral-300 py-0.5"><span>{k}</span><span>{Math.round(v).toLocaleString('fr-FR')}</span></p>)}
          {!Object.keys(charges).length && <p className="text-neutral-600">Aucune</p>}
          <p className="flex justify-between text-white border-t border-neutral-800 mt-2 pt-2"><span>Total</span><span>{fmt(r.charges)}</span></p>
        </div>
        <div>
          <p className="text-neutral-500 uppercase tracking-wider mb-2">Bilan</p>
          <p className="flex justify-between text-neutral-300 py-0.5"><span>Situation au 1er janvier</span><span>{Math.round(r.valeurDebut).toLocaleString('fr-FR')}</span></p>
          {mouvements.map(([k, v]) => <p key={k} className="flex justify-between text-neutral-400 py-0.5"><span>{k}</span><span>{signed(v)}</span></p>)}
          <p className={`flex justify-between py-0.5 ${tint(r.resultat)}`}><span>Résultat de l'année</span><span>{signed(r.resultat)}</span></p>
          <p className="flex justify-between text-white border-t border-neutral-800 mt-2 pt-2"><span>Situation au 31 décembre</span><span>{fmt(r.valeurFin)}</span></p>
          {r.reserveFin > 0 && <p className="text-neutral-500 mt-1">dont réserves : {fmt(r.reserveFin)}</p>}
          {r.placeFin > 0 && <p className="text-neutral-500 mt-1">dont placé : {fmt(r.placeFin)}</p>}
          {r.ownershipPct < 1 && <p className="text-neutral-500 mt-2">Chiffres à 100 %. Le groupe en compte {Math.round(r.ownershipPct * 100)} %.</p>}
        </div>
      </div>
    </details>
  );
}

export default function BilanAnnuelPage({ companies }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [year, setYear] = useState(new Date().getFullYear());

  useEffect(() => {
    let cancelled = false;
    Promise.all(Object.values(companies).map(async (c) => {
      const [t, v] = await Promise.all([
        TransactionAPI.getAll(c.id).catch(() => ({ data: [] })),
        c.usesValuations ? ValuationAPI.getAll(c.id).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
      ]);
      return [c.id, { txs: t.data || [], valuations: v.data || [] }];
    }))
      .then(entries => { if (!cancelled) setData(Object.fromEntries(entries)); })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [companies]);

  const years = useMemo(() => (data ? availableYears(data) : []), [data]);
  const bilan = useMemo(() => (data ? groupYear(companies, data, year) : null), [data, year, companies]);
  const lecture = useMemo(() => (data ? interpret(bilan, groupYear(companies, data, year - 1), { today: todayIso() }) : []), [bilan, data, year, companies]);

  if (error) return <div className="p-8 text-sm text-red-400">Bilan indisponible : {error}</div>;
  if (!bilan) return <div className="p-8 text-sm text-neutral-500">Chargement du bilan…</div>;
  const g = bilan.groupe;
  const groupRow = { ...g, name: 'Groupe Abayili Holdings (part détenue)', ownershipPct: 1 };

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-light tracking-tight">Bilan annuel {year}</h2>
          <p className="text-neutral-500 text-sm mt-1">Chaque société, puis le groupe Abayili Holdings : la somme de ses sociétés, à hauteur de la part détenue</p>
        </div>
        <div className="flex gap-1">
          {years.map(y => (
            <button key={y} onClick={() => setYear(y)} className={`px-3 py-1.5 rounded-lg text-sm ${y === year ? 'bg-white text-neutral-900' : 'text-neutral-400 hover:text-white bg-neutral-800/50'}`}>{y}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          ['Résultat du groupe', `${signed(g.resultat)} FCFA`, tint(g.resultat)],
          ['Produits', fmt(g.produits), 'text-white'],
          ['Charges', fmt(g.charges), 'text-white'],
          ['Patrimoine au 31/12', fmt(g.valeurFin), 'text-white'],
        ].map(([label, value, cls]) => (
          <div key={label} className="bg-neutral-900/50 rounded-2xl border border-neutral-800/50 p-5">
            <p className="text-[10px] text-neutral-500 uppercase tracking-wider mb-2">{label}</p>
            <p className={`text-lg font-light ${cls}`}>{value}</p>
          </div>
        ))}
      </div>

      <div className="bg-neutral-900/50 rounded-2xl border border-neutral-800/50 p-6 mb-6">
        <h3 className="text-sm text-neutral-400 uppercase tracking-wider mb-4">Lecture de l'année</h3>
        <ul className="space-y-2.5">
          {lecture.map((i, k) => (
            <li key={k} className="flex gap-3 text-sm text-neutral-300 leading-relaxed">
              <span className={`mt-2 w-1.5 h-1.5 rounded-full shrink-0 ${TONE_DOT[i.tone]}`} />
              <span>{i.text}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="bg-neutral-900/50 rounded-2xl border border-neutral-800/50 overflow-hidden mb-6">
        <div className="p-6 pb-3">
          <h3 className="text-sm text-neutral-400 uppercase tracking-wider">Bilan par société</h3>
          <p className="text-[11px] text-neutral-600 mt-1">En FCFA. Capital = apports reçus moins retraits, envois et dividendes versés. Clôture = ouverture + capital + résultat.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead>
              <tr className="border-b border-neutral-800/50 text-xs text-neutral-500 uppercase tracking-wider">
                <th className="text-left px-4 py-3 font-normal">Société</th>
                <th className="text-right px-4 py-3 font-normal">Produits</th>
                <th className="text-right px-4 py-3 font-normal">Charges</th>
                <th className="text-right px-4 py-3 font-normal">Résultat</th>
                <th className="text-right px-4 py-3 font-normal">Ouverture 1/1</th>
                <th className="text-right px-4 py-3 font-normal">Capital</th>
                <th className="text-right px-4 py-3 font-normal">Clôture 31/12</th>
              </tr>
            </thead>
            <tbody>
              {bilan.societes.map(s => (
                [<Row key={s.id} r={s} />, ...s.departements.map(d => <Row key={d.id} r={d} indent />)]
              ))}
              {bilan.dividendesInternes > 0 && (
                <tr className="border-b border-neutral-800/30">
                  <td className="px-4 py-3 text-sm text-neutral-400">Élimination des dividendes internes</td>
                  <td className="px-4 py-3 text-sm text-right text-neutral-400">−{Math.round(bilan.dividendesInternes).toLocaleString('fr-FR')}</td>
                  <td />
                  <td className="px-4 py-3 text-sm text-right text-neutral-400">−{Math.round(bilan.dividendesInternes).toLocaleString('fr-FR')}</td>
                  <td colSpan={3} />
                </tr>
              )}
              <Row r={groupRow} strong />
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-3 mb-6">
        {bilan.societes.map(s => <CompanyDetail key={s.id} r={s} />)}
      </div>

      <p className="text-[11px] text-neutral-600 leading-relaxed">
        Règles de calcul : les apports de capital, les envois d'Abayili Investissement à ses départements et sociétés, tes prélèvements personnels, les retraits vers tes réserves et les achats d'actifs ne sont ni des produits ni des charges.
        Les dividendes versés à Abayili Investissement sont un produit pour elle, mais ne comptent pas deux fois dans le groupe. ForgeSafe compte pour 50 %.
        Le FCP est valorisé au dernier relevé de chaque fonds avant le 31/12. Seules les transactions validées sont comptées.
        {Math.abs(bilan.controle.ecart) > 1 && ` Contrôle d'équilibre : écart de ${fmt(bilan.controle.ecart)}.`}
      </p>
    </div>
  );
}
