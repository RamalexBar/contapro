import { createBrowserRouter } from "react-router-dom";
import { RootLayout } from "./RootLayout";
import { HomeRoute } from "./HomeRoute";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { RegisterPage } from "../features/auth/pages/RegisterPage";
import { ForgotPasswordPage } from "../features/auth/pages/ForgotPasswordPage";
import { ResetPasswordPage } from "../features/auth/pages/ResetPasswordPage";
import { EnterWithLinkPage } from "../features/auth/pages/EnterWithLinkPage";
import { ChangePasswordPage } from "../features/auth/pages/ChangePasswordPage";
import { PrivacyPolicyPage } from "../features/marketing/pages/PrivacyPolicyPage";
import { DashboardPage } from "../features/dashboard/pages/DashboardPage";
import { ProductListPage } from "../features/inventory/pages/ProductListPage";
import { POSPage } from "../features/pos/pages/POSPage";
import { CashSessionPage } from "../features/cash/pages/CashSessionPage";
import { EmployeeListPage } from "../features/employees/pages/EmployeeListPage";
import { PayrollPage } from "../features/payroll/pages/PayrollPage";
import { PayrollLiquidationPage } from "../features/payroll/pages/PayrollLiquidationPage";
import { TimeTrackingPage } from "../features/timetracking/pages/TimeTrackingPage";
import { TimeOffPage } from "../features/time-off/pages/TimeOffPage";
import { RbacPage } from "../features/rbac/pages/RbacPage";
import { CustomerListPage } from "../features/customers/pages/CustomerListPage";
import { OpportunitiesPage } from "../features/crm/pages/OpportunitiesPage";
import { AuditLogPage } from "../features/audit/pages/AuditLogPage";
import { QuotesAndNotesPage } from "../features/pos/pages/QuotesAndNotesPage";
import { AccountingPage } from "../features/accounting/pages/AccountingPage";
import { JournalBookPage } from "../features/accounting/pages/JournalBookPage";
import { BankingPage } from "../features/accounting/pages/BankingPage";
import { ExogenaPage } from "../features/accounting/pages/ExogenaPage";
import { SuppliersPage } from "../features/suppliers/pages/SuppliersPage";
import { PurchaseOrdersPage } from "../features/suppliers/pages/PurchaseOrdersPage";
import { ExpensesPage } from "../features/expenses/pages/ExpensesPage";
import { CollectionsPage } from "../features/collections/pages/CollectionsPage";
import { BillingPage } from "../features/billing/pages/BillingPage";
import { RecurringInvoicesPage } from "../features/recurring-invoices/pages/RecurringInvoicesPage";
import { CommissionsPage } from "../features/commissions/pages/CommissionsPage";
import { FixedAssetsPage } from "../features/fixed-assets/pages/FixedAssetsPage";
import { IntegrationsPage } from "../features/integrations/pages/IntegrationsPage";
import { CompanyProfilePage } from "../features/company/pages/CompanyProfilePage";
import { ManualInvoicePage } from "../features/manual-invoicing/pages/ManualInvoicePage";
import { PlatformAdminLoginPage } from "../features/platform-admin/pages/PlatformAdminLoginPage";
import { PlatformDashboardPage } from "../features/platform-admin/pages/PlatformDashboardPage";
import { PlansPage } from "../features/platform-admin/pages/PlansPage";
import { SubscriptionsPage } from "../features/platform-admin/pages/SubscriptionsPage";
import { CompaniesPage } from "../features/platform-admin/pages/CompaniesPage";
import { ContactMessagesPage } from "../features/platform-admin/pages/ContactMessagesPage";
import { PlatformAdminsPage } from "../features/platform-admin/pages/PlatformAdminsPage";
import { PayrollParametersPage } from "../features/platform-admin/pages/PayrollParametersPage";
import { PlatformProtectedRoute } from "../features/platform-admin/routes/PlatformProtectedRoute";
import { ProtectedRoute } from "./ProtectedRoute";
import { ReportsPage } from "../features/reports/pages/ReportsPage";
import { SalesReportPage } from "../features/reports/pages/SalesReportPage";
import { ReceivablesAsOfPage } from "../features/collections/pages/ReceivablesAsOfPage";
import { RemissionsPage } from "../features/remissions/pages/RemissionsPage";
import { OfficialBooksPage } from "../features/reports/pages/OfficialBooksPage";

export const router = createBrowserRouter([
  {
    // ContactWidget se monta una sola vez aca (ver RootLayout.tsx) y aparece en toda la landing y
    // la app -- las rutas de /admin/* (panel de plataforma) quedan FUERA a proposito, abajo.
    element: <RootLayout />,
    children: [
      { path: "/", element: <HomeRoute /> },
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
      { path: "/forgot-password", element: <ForgotPasswordPage /> },
      { path: "/reset-password", element: <ResetPasswordPage /> },
      { path: "/entrar", element: <EnterWithLinkPage /> },
      { path: "/privacidad", element: <PrivacyPolicyPage /> },
      {
        path: "/dashboard",
        element: (
          <ProtectedRoute>
            <DashboardPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/products",
        element: (
          <ProtectedRoute>
            <ProductListPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/pos",
        element: (
          <ProtectedRoute>
            <POSPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/reports/official-books",
        element: (
          <ProtectedRoute>
            <OfficialBooksPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/reports/sales",
        element: (
          <ProtectedRoute>
            <SalesReportPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/reports",
        element: (
          <ProtectedRoute>
            <ReportsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/cash",
        element: (
          <ProtectedRoute>
            <CashSessionPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/employees",
        element: (
          <ProtectedRoute>
            <EmployeeListPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/payroll",
        element: (
          <ProtectedRoute>
            <PayrollPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/payroll/:id/liquidar",
        element: (
          <ProtectedRoute>
            <PayrollLiquidationPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/timetracking",
        element: (
          <ProtectedRoute>
            <TimeTrackingPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/time-off",
        element: (
          <ProtectedRoute>
            <TimeOffPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/rbac",
        element: (
          <ProtectedRoute>
            <RbacPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/customers",
        element: (
          <ProtectedRoute>
            <CustomerListPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/crm",
        element: (
          <ProtectedRoute>
            <OpportunitiesPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/audit",
        element: (
          <ProtectedRoute>
            <AuditLogPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/reports/receivables-as-of",
        element: (
          <ProtectedRoute>
            <ReceivablesAsOfPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/remissions",
        element: (
          <ProtectedRoute>
            <RemissionsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/quotes-notes",
        element: (
          <ProtectedRoute>
            <QuotesAndNotesPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/accounting",
        element: (
          <ProtectedRoute>
            <AccountingPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/accounting/journal",
        element: (
          <ProtectedRoute>
            <JournalBookPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/accounting/banks",
        element: (
          <ProtectedRoute>
            <BankingPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/accounting/exogena",
        element: (
          <ProtectedRoute>
            <ExogenaPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/suppliers",
        element: (
          <ProtectedRoute>
            <SuppliersPage key="suppliers" />
          </ProtectedRoute>
        ),
      },
      {
        // Misma pantalla, abierta en la pestana Compras: es lo que se usa a diario (factura con foto).
        path: "/purchases",
        element: (
          <ProtectedRoute>
            <SuppliersPage key="purchases" initialSection="purchases" />
          </ProtectedRoute>
        ),
      },
      {
        path: "/purchase-orders",
        element: (
          <ProtectedRoute>
            <PurchaseOrdersPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/expenses",
        element: (
          <ProtectedRoute>
            <ExpensesPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/collections",
        element: (
          <ProtectedRoute>
            <CollectionsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/account/password",
        element: (
          <ProtectedRoute>
            <ChangePasswordPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/billing",
        element: (
          <ProtectedRoute>
            <BillingPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/recurring-invoices",
        element: (
          <ProtectedRoute>
            <RecurringInvoicesPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/commissions",
        element: (
          <ProtectedRoute>
            <CommissionsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/fixed-assets",
        element: (
          <ProtectedRoute>
            <FixedAssetsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/integrations",
        element: (
          <ProtectedRoute>
            <IntegrationsPage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/company/profile",
        element: (
          <ProtectedRoute>
            <CompanyProfilePage />
          </ProtectedRoute>
        ),
      },
      {
        path: "/manual-invoices",
        element: (
          <ProtectedRoute>
            <ManualInvoicePage />
          </ProtectedRoute>
        ),
      },
    ],
  },
  { path: "/admin/login", element: <PlatformAdminLoginPage /> },
  {
    path: "/admin",
    element: (
      <PlatformProtectedRoute>
        <PlatformDashboardPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/plans",
    element: (
      <PlatformProtectedRoute>
        <PlansPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/subscriptions",
    element: (
      <PlatformProtectedRoute>
        <SubscriptionsPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/companies",
    element: (
      <PlatformProtectedRoute>
        <CompaniesPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/messages",
    element: (
      <PlatformProtectedRoute>
        <ContactMessagesPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/payroll-parameters",
    element: (
      <PlatformProtectedRoute>
        <PayrollParametersPage />
      </PlatformProtectedRoute>
    ),
  },
  {
    path: "/admin/admins",
    element: (
      <PlatformProtectedRoute>
        <PlatformAdminsPage />
      </PlatformProtectedRoute>
    ),
  },
]);
