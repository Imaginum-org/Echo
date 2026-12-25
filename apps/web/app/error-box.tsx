import { AlertIcon } from "./icons";

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="alert alert-bad" role="alert">
      <AlertIcon />
      <div>
        <strong>Echo can&apos;t load this page yet.</strong>
        <p>{message}</p>
        <p className="small">The setup steps are in README.md, under Setup.</p>
      </div>
    </div>
  );
}
