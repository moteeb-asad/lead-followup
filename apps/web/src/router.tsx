import { createBrowserRouter, Navigate } from "react-router";
import RouteError from "./components/RouteError";
import AdminLayout from "./layouts/AdminLayout";
import AuthLayout from "./layouts/AuthLayout";
import DashboardPage from "./pages/admin/DashboardPage";
import LeadDetailPage from "./pages/admin/LeadDetailPage";
import LeadsPage from "./pages/admin/LeadsPage";
import LoginPage from "./pages/admin/LoginPage";
import SettingsPage from "./pages/admin/SettingsPage";
import LeadFormPage from "./pages/LeadFormPage";
import NotFoundPage from "./pages/NotFoundPage";

// /form is public. Everything under /admin is for the business owner and will
// require a session once login exists (week 2).
export const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/form" replace /> },
  { path: "/form", element: <LeadFormPage /> },
  {
    element: <AuthLayout />,
    children: [{ path: "/admin/login", element: <LoginPage /> }],
  },
  {
    path: "/admin",
    element: <AdminLayout />,
    children: [
      {
        // Inside the layout, so the sidebar stays when a page crashes.
        errorElement: <RouteError />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: "leads", element: <LeadsPage /> },
          { path: "leads/:leadId", element: <LeadDetailPage /> },
          { path: "settings", element: <SettingsPage /> },
        ],
      },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
]);
