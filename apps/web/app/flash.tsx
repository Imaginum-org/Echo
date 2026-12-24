export function Flash({ saved, error }: { saved?: string; error?: string }) {
  if (error) return <div className="panel error" role="alert">{error}</div>;
  if (saved) return <div className="panel" role="status">{saved}</div>;
  return null;
}
