// The campaign's brand mark.
/** Brand logos will come from the campaign's data; until then, the brand's name on surface-sunk. */
export function Logo({ name, size }: { name: string; size: number }) {
  return (
    <span className="inline-flex flex-none items-center justify-center bg-surface-sunk font-display font-extrabold text-ink"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.29), fontSize: Math.round(size * 0.27) }} aria-hidden="true">
      {name.toLowerCase().replace(/[^a-zăâîșț]/g, "").slice(0, 4)}
    </span>
  );
}

