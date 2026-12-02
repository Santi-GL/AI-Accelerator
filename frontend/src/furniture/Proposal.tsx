/**
 * Una propuesta del agente: boceto 2D, vista 3D y presupuesto de materiales.
 * Sirve igual para lo que el diseñador está revisando (argumentos de la
 * aprobación pendiente) y para lo que ya se guardó.
 */

import { lazy, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  eur,
  svgSrc,
  type BudgetData,
  type BudgetItem,
  type Design,
} from './lib';

const Viewer3D = lazy(() => import('./Viewer3D'));

const CONFIDENCE: Record<string, string> = { low: 'baja', medium: 'media', high: 'alta' };

type Tab = 'sketch' | '3d' | 'budget';

const lineTotal = (i: BudgetItem) => Math.round(i.quantity * i.unit_price * 100) / 100;

/**
 * Totales para mostrar. Mismas reglas que el servidor (furniture_logic.sanitize_budget):
 * suma sin redondear por línea, imprevistos 0–25 % (10 % si falta o es inválido) y un único
 * redondeo. El servidor recalcula los definitivos al guardar.
 */
export function totalsOf(budget: BudgetData) {
  const subtotal =
    budget.subtotal ??
    Math.round((budget.items ?? []).reduce((s, i) => s + i.quantity * i.unit_price, 0) * 100) / 100;
  const raw = budget.contingency_pct;
  const pct = typeof raw === 'number' && raw >= 0 && raw <= 25 ? raw : 10;
  const total = budget.total ?? Math.round(subtotal * (1 + pct / 100) * 100) / 100;
  return { subtotal, total, contingency: Math.round((total - subtotal) * 100) / 100 };
}

export default function Proposal({
  svg,
  design,
  budget,
  color,
  title,
}: {
  svg: string | null | undefined;
  design: Design | null | undefined;
  budget: BudgetData | null | undefined;
  color: string;
  title: string;
}) {
  const [tab, setTab] = useState<Tab>('sketch');
  const tabs: [Tab, string][] = [
    ['sketch', 'Boceto 2D'],
    ['3d', 'Vista 3D'],
    ['budget', 'Presupuesto'],
  ];

  return (
    <div>
      <nav className="my-3 flex gap-2" aria-label="Contenido de la propuesta">
        {tabs.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={tab === key ? 'default' : 'outline'}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
      </nav>

      {tab === 'sketch' &&
        (svg ? (
          <img
            src={svgSrc(svg)}
            alt={`Boceto: ${title}`}
            className="w-full max-w-3xl rounded-md bg-white"
          />
        ) : (
          <p>Esta propuesta no incluye boceto.</p>
        ))}

      {tab === '3d' &&
        (design ? (
          <Suspense fallback={<p>Cargando vista 3D…</p>}>
            <Viewer3D design={design} color={color} />
          </Suspense>
        ) : (
          <p>Esta propuesta no incluye modelo 3D.</p>
        ))}

      {tab === 'budget' && <BudgetSheet budget={budget} />}
    </div>
  );
}

function BudgetSheet({ budget }: { budget: BudgetData | null | undefined }) {
  if (!budget || !budget.items?.length) return <p>Esta propuesta no incluye presupuesto.</p>;
  const currency = budget.currency ?? 'EUR';
  const { subtotal, total, contingency } = totalsOf(budget);
  const cell = 'border-b px-2 py-1.5 text-left text-sm align-top';
  const num = `${cell} text-right whitespace-nowrap`;

  return (
    <div>
      <h3 className="my-1 font-semibold">Ficha de presupuesto (solo materiales)</h3>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={cell}>Concepto</th>
              <th className={num}>Cantidad</th>
              <th className={num}>Precio ud.</th>
              <th className={num}>Importe</th>
              <th className={cell}>Fuente</th>
            </tr>
          </thead>
          <tbody>
            {budget.items.map((item, idx) => (
              <tr key={idx}>
                <td className={cell}>
                  {item.concept}
                  {item.note && <div className="text-xs text-muted-foreground">{item.note}</div>}
                </td>
                <td className={num}>
                  {item.quantity} {item.unit}
                </td>
                <td className={num}>{eur(item.unit_price, currency)}</td>
                <td className={num}>{eur(lineTotal(item), currency)}</td>
                <td className={cell}>
                  {item.source_url ? (
                    <a
                      className="underline"
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      enlace
                    </a>
                  ) : (
                    <em>estimado</em>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className={cell} colSpan={3}>
                Subtotal materiales
              </td>
              <td className={num}>{eur(subtotal, currency)}</td>
              <td className={cell} />
            </tr>
            <tr>
              <td className={cell} colSpan={3}>
                Imprevistos ({budget.contingency_pct ?? 0} %)
              </td>
              <td className={num}>{eur(contingency, currency)}</td>
              <td className={cell} />
            </tr>
            <tr>
              <td className={`${cell} font-bold`} colSpan={3}>
                Total estimado (sin IVA ni mano de obra)
              </td>
              <td className={`${num} font-bold`}>{eur(total, currency)}</td>
              <td className={cell} />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-sm">
        Fiabilidad de la estimación:{' '}
        <strong>{budget.confidence ? CONFIDENCE[budget.confidence] : '—'}</strong>
      </p>
      {!!budget.assumptions?.length && (
        <details className="mt-1">
          <summary className="cursor-pointer text-sm">Supuestos</summary>
          <ul className="ml-5 list-disc text-sm">
            {budget.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </details>
      )}
      {!!budget.sources?.length && (
        <details className="mt-1">
          <summary className="cursor-pointer text-sm">
            Fuentes consultadas ({budget.sources.length})
          </summary>
          <ul className="ml-5 list-disc text-sm">
            {budget.sources.map((s) => (
              <li key={s.url}>
                <a className="underline" href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
