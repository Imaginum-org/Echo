import { AlertIcon, CheckIcon } from "./icons";

export function Flash({ saved, error }: { saved?: string; error?: string }) {
  if (error)
    return (
      <div className="alert alert-bad" role="alert">
        <AlertIcon />
        <div>{error}</div>
      </div>
    );
  if (saved)
    return (
      <div className="alert alert-ok" role="status">
        <CheckIcon />
        <div>{saved}</div>
      </div>
    );
  return null;
}
