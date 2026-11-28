// Credit line: the active basemap's attribution and the hazard data credit.

export function CreditLine({ basemap, data }: { basemap?: string; data?: string }) {
  const parts = [basemap, data].filter(Boolean);
  if (parts.length === 0) return null;
  return <footer className="credit-line">{parts.join(' · ')}</footer>;
}
