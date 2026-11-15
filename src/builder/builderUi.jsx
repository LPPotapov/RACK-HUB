// Small form primitives for the tournament builder, styled to match the
// Canaletto director UI (Panel/ActionButton come from canaletto/ui.jsx).

export const Field = ({ label, hint, children }) => (
  <label className="block">
    <span className="mb-1 block font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-canaletto-lavender/80">{hint}</span>}
  </label>
);

const inputClass = 'w-full rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-2 text-sm text-canaletto-cream focus:border-canaletto-gold focus:outline-none disabled:opacity-50';

export const TextInput = (props) => <input type="text" className={inputClass} {...props} />;

export const NumberInput = ({ value, onChange, ...props }) => (
  <input
    type="number"
    className={inputClass}
    value={value ?? ''}
    onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    {...props}
  />
);

export const Select = ({ value, onChange, options, ...props }) => (
  <select className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...props}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);

export const Toggle = ({ checked, onChange, label, disabled }) => (
  <label className={`flex items-center gap-2 text-sm text-canaletto-cream ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
    <input type="checkbox" className="h-4 w-4 accent-canaletto-gold" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

export const ErrorList = ({ errors, title = 'Fix before starting' }) => (errors && errors.length > 0 ? (
  <div className="rounded border border-canaletto-magenta/60 bg-canaletto-magenta/10 px-4 py-3 text-sm text-canaletto-cream">
    <div className="mb-1 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-magenta">{title}</div>
    <ul className="list-disc space-y-0.5 pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
  </div>
) : null);

export const WarningList = ({ title = 'Warnings', warnings }) => (warnings && warnings.length > 0 ? (
  <div className="rounded border border-canaletto-gold/60 bg-canaletto-gold/10 px-4 py-3 text-sm text-canaletto-cream">
    <div className="mb-1 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-gold">{title}</div>
    <ul className="list-disc space-y-0.5 pl-5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
  </div>
) : null);

export const Banner = ({ message, onClose }) => (message ? (
  <div className="mb-4 flex items-start justify-between gap-4 whitespace-pre-line rounded border border-canaletto-magenta/60 bg-canaletto-magenta/10 px-4 py-3 text-sm text-canaletto-cream">
    <span>{message}</span>
    <button type="button" className="font-bold text-canaletto-magenta" onClick={onClose}>✕</button>
  </div>
) : null);

export const Modal = ({ title, children, onClose }) => (
  <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-10">
    <div className="w-full max-w-2xl rounded border border-canaletto-border bg-canaletto-bg shadow-2xl">
      <div className="flex items-center justify-between border-b border-canaletto-border px-5 py-3">
        <h2 className="font-condensed text-2xl font-black uppercase tracking-wide text-canaletto-cream">{title}</h2>
        {onClose && <button type="button" className="text-canaletto-lavender hover:text-canaletto-cream" onClick={onClose}>✕</button>}
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </div>
  </div>
);

// Simple up/down reorder list for manual seeds.
export const OrderList = ({ items, onChange, render }) => (
  <ol className="space-y-1">
    {items.map((item, i) => (
      <li key={item.id} className="flex items-center gap-2 rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-1.5 text-sm text-canaletto-cream">
        <span className="w-8 font-condensed font-bold text-canaletto-gold">#{i + 1}</span>
        <span className="flex-1">{render(item)}</span>
        <button type="button" disabled={i === 0} className="px-2 text-canaletto-lavender disabled:opacity-30" onClick={() => { const n = [...items]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onChange(n); }}>▲</button>
        <button type="button" disabled={i === items.length - 1} className="px-2 text-canaletto-lavender disabled:opacity-30" onClick={() => { const n = [...items]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; onChange(n); }}>▼</button>
      </li>
    ))}
  </ol>
);
