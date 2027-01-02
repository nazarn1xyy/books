import { Route, Routes } from 'react-router-dom';
import { AuthPage, GuestRoute, ProtectedRoute } from '@/features/auth';
import { AppLayout, BareLayout } from './layouts/AppLayout';
import { PageFallback } from './layouts/PageFallback';
import { AdminPage, HomePage, MyBooksPage, ReaderPage, SearchPage } from './routes';

export function AppRoutes() {
  return (
    <div className="h-full bg-app">
      <Routes>
        <Route element={<BareLayout />}>
          <Route
            path="/auth"
            element={
              <GuestRoute fallback={<PageFallback />}>
                <AuthPage />
              </GuestRoute>
            }
          />
          <Route
            path="/reader/:id"
            element={
              <ProtectedRoute fallback={<PageFallback />}>
                <ReaderPage />
              </ProtectedRoute>
            }
          />
        </Route>
        <Route
          element={
            <ProtectedRoute fallback={<PageFallback />}>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/" element={<HomePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/my-books" element={<MyBooksPage />} />
          <Route path="/admin" element={<AdminPage />} />
        </Route>
      </Routes>
    </div>
  );
}
