// Credit line: the active basemap's attribution and the hazard data credit.

export function CreditLine({ basemap, data, terrain }: { basemap?: string; data?: string; terrain: boolean }) {
  const parts = [basemap, data].filter(Boolean);
  if (parts.length === 0 && !terrain) return null;
  return (
    <footer className="credit-line">
      {parts.join(' · ')}
      {terrain && <>{parts.length > 0 && ' · '}<a href="https://mapterhorn.com/attribution/" target="_blank" rel="noreferrer">© Mapterhorn</a></>}
    </footer>
  );
}
