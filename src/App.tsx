/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AiAssistant } from './components/AiAssistant';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { DocumentLibrary } from './components/DocumentLibrary';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExpenseAnalytics } from './components/ExpenseAnalytics';
import { FinancialReports } from './components/FinancialReports';
import { GstManagement } from './components/GstManagement';
import { InventoryManager } from './components/InventoryManager';
import { Layout } from './components/Layout';
import { PartiesManager } from './components/PartiesManager';
import { PurchaseManagement } from './components/PurchaseManagement';
import { ReconciliationCentre } from './components/ReconciliationCentre';
import { SalesInvoicing } from './components/SalesInvoicing';
import { SettingsView } from './components/SettingsView';
import { FinanceProvider, useFinance } from './context/FinanceContext';

const ActiveWorkspaceModule: React.FC = () => {
  const { activeModule } = useFinance();

  switch (activeModule) {
    case 'dashboard':
      return <DashboardView />;
    case 'parties':
      return <PartiesManager />;
    case 'sales':
      return <SalesInvoicing />;
    case 'purchases':
      return <PurchaseManagement />;
    case 'gst':
      return <GstManagement />;
    case 'expenses':
      return <ExpenseAnalytics />;
    case 'reconciliation':
      return <ReconciliationCentre />;
    case 'inventory':
      return <InventoryManager />;
    case 'documents':
      return <DocumentLibrary />;
    case 'reports':
      return <FinancialReports />;
    case 'assistant':
      return <AiAssistant />;
    case 'settings':
      return <SettingsView />;
    default:
      return <DashboardView />;
  }
};

export default function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <AuthGate>
          <Layout>
            <ActiveWorkspaceModule />
          </Layout>
        </AuthGate>
      </FinanceProvider>
    </ErrorBoundary>
  );
}
