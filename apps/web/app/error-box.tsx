export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="panel error">
      <strong>Something isn't set up yet.</strong>
      <p>{message}</p>
      <p className="muted">See README.md for the setup steps.</p>
    </div>
  );
}
