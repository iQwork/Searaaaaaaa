import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error) {
    console.error('UI Boundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F6F3] px-6 text-center text-[#171717]">
          <h1 className="font-display text-3xl font-bold">حدث خطأ غير متوقع</h1>
          <p className="mt-3 max-w-md text-sm text-[#6B6760]">
            تعذر إتمام العملية الحالية. يمكنك إعادة تحميل الصفحة للمتابعة بأمان.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 bg-[#1E1D1B] px-6 py-2.5 text-sm font-medium text-[#F7F6F3] transition hover:bg-[#35332E]"
          >
            إعادة تحميل الصفحة
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
