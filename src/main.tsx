import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

type BoundaryState = { error: Error | null };

class RootErrorBoundary extends React.Component<
  React.PropsWithChildren,
  BoundaryState
> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('VoiceBloom render error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="min-h-screen bg-slate-950 px-5 py-12 text-slate-100">
          <section className="mx-auto max-w-2xl rounded-2xl border border-rose-500/30 bg-slate-900 p-6 shadow-xl">
            <h1 className="text-xl font-bold text-rose-300">VoiceBloom chưa thể hiển thị</h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Ứng dụng gặp lỗi khi khởi tạo giao diện. Thông tin bên dưới giúp xác định đúng nguyên nhân; các dữ liệu đã lưu trong trình duyệt không bị xóa.
            </p>
            <pre className="mt-4 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 text-xs text-rose-200">
              {this.state.error.message || String(this.state.error)}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
            >
              Tải lại ứng dụng
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  document.body.innerHTML =
    '<main style="padding:24px;font:16px sans-serif">Không tìm thấy phần tử khởi chạy VoiceBloom (#root). Vui lòng tải lại trang.</main>';
} else {
  createRoot(rootElement).render(
    <React.StrictMode>
      <RootErrorBoundary>
        <App />
      </RootErrorBoundary>
    </React.StrictMode>
  );
}
