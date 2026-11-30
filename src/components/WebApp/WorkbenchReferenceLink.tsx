export function WorkbenchReferenceLink() {
  // The 2.0 preview API is currently served by the local development server.
  if (!import.meta.env.DEV) return null;

  return (
    <a className="workbench-reference-link" href="/api/ai/v1/manifest" target="_blank" rel="help noopener">
      排轴操作与资料
    </a>
  );
}
