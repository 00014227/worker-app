import { lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
// Mini App в Telegram. Импорт обычный, не lazy: единственный <Suspense>
// живёт внутри Layout, а эта страница снаружи — ленивая упала бы без заглушки.
import MiniAppPage from './tg/MiniAppPage';
import DashboardPage from './pages/DashboardPage';
const ShipmentsPage = lazy(() => import('./pages/ShipmentsPage'));
const NewShipmentPage = lazy(() => import('./pages/NewShipmentPage'));
const ShipmentDetailPage = lazy(() => import('./pages/ShipmentDetailPage'));
const EditShipmentPage = lazy(() => import('./pages/EditShipmentPage'));
const RateRequestsPage = lazy(() => import('./pages/RateRequestsPage'));
// Пилот CRM: скрытый раздел для админа, пункта меню нет — только прямая ссылка.
const CrmPilotPage = lazy(() => import('./pages/CrmPilotPage'));
const NewRateRequestPage = lazy(() => import('./pages/NewRateRequestPage'));
const ContractorsPage = lazy(() => import('./pages/ContractorsPage'));
const CustomersPage = lazy(() => import('./pages/CustomersPage'));
const TelegramAccountsPage = lazy(() => import('./pages/TelegramAccountsPage'));
const RateRequestDetailPage = lazy(
  () => import('./pages/RateRequestDetailPage'),
);
const MapPage = lazy(() => import('./pages/MapPage'));
const AiDealPage = lazy(() => import('./pages/AiDealPage'));
const TariffSourcesPage = lazy(() => import('./pages/TariffSourcesPage'));
const TariffCalculatorPage = lazy(() => import('./pages/TariffCalculatorPage'));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage'));
const CounterpartyCheckPage = lazy(
  () => import('./pages/CounterpartyCheckPage'),
);
const ContractDiffPage = lazy(() => import('./pages/ContractDiffPage'));
const ReceivablesPage = lazy(() => import('./pages/ReceivablesPage'));
const MemosPage = lazy(() => import('./pages/MemosPage'));
const MemoCardPage = lazy(() => import('./pages/MemoCardPage'));
const MemoSettingsPage = lazy(() => import('./pages/MemoSettingsPage'));

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Вне ProtectedRoute: человека опознаёт Telegram, логин в кабинете не нужен. */}
        <Route path="/tg/memo" element={<MiniAppPage />} />
        <Route
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/shipments" element={<ShipmentsPage />} />
          <Route path="/shipments/new" element={<NewShipmentPage />} />
          <Route path="/shipments/:id" element={<ShipmentDetailPage />} />
          <Route path="/shipments/:id/edit" element={<EditShipmentPage />} />
          <Route path="/rate-requests" element={<RateRequestsPage />} />
          <Route path="/rate-requests/new" element={<NewRateRequestPage />} />
          <Route
            path="/rate-requests/:id"
            element={<RateRequestDetailPage />}
          />
          <Route path="/crm-pilot" element={<CrmPilotPage />} />
          <Route path="/contractors" element={<ContractorsPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/receivables" element={<ReceivablesPage />} />
          <Route path="/memos" element={<MemosPage />} />
          <Route path="/memos/settings" element={<MemoSettingsPage />} />
          <Route path="/memos/:id" element={<MemoCardPage />} />
          <Route path="/telegram-accounts" element={<TelegramAccountsPage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/ai-deal" element={<AiDealPage />} />
          <Route path="/tariff-sources" element={<TariffSourcesPage />} />
          <Route path="/calculator" element={<TariffCalculatorPage />} />
          <Route path="/employees" element={<EmployeesPage />} />
          <Route
            path="/counterparty-check"
            element={<CounterpartyCheckPage />}
          />
          <Route path="/contract-diff" element={<ContractDiffPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
