import { Link } from "react-router";

// Shown instead of a page that threw while rendering.
export default function RouteError() {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <h1 className="text-xl font-bold">Something went wrong</h1>
      <p>This page couldn't be shown.</p>
      <Link to="/admin" className="underline underline-offset-4">
        Back to the dashboard
      </Link>
    </div>
  );
}
