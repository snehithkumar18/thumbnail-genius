import { Component, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: any) {
    console.error("React ErrorBoundary caught an exception:", error, errorInfo);

    // Auto-recover if a new production deployment caused stale chunk 404s
    const msg = error?.message || "";
    if (
      msg.includes("dynamically imported module") ||
      msg.includes("Importing a module script failed") ||
      msg.includes("Failed to fetch dynamically imported module") ||
      msg.includes("Loading chunk")
    ) {
      const last = Number(sessionStorage.getItem("stale_chunk_reload") || "0");
      const now = Date.now();
      if (now - last > 8000) {
        sessionStorage.setItem("stale_chunk_reload", String(now));
        // Clear caches and reload
        if ("caches" in window) {
          caches.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
        }
        window.location.reload();
      }
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  handleGoHome = () => {
    window.location.href = "/";
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-8 bg-background">
          <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4 ring-8 ring-primary/5">
            <AlertTriangle className="h-8 w-8 text-primary" />
          </div>
          <h2 className="text-xl font-heading font-bold text-foreground mb-2">
            {this.props.fallbackTitle || "Something went wrong"}
          </h2>
          <p className="text-sm text-muted-foreground mb-6 max-w-md">
            {this.state.error?.message && !this.state.error.message.includes("dynamically")
              ? this.state.error.message
              : "We ran into a temporary issue loading this page. Please refresh or return to safety."}
          </p>
          <div className="flex gap-3">
            <Button onClick={this.handleRetry} variant="default" className="gap-2">
              <RefreshCw className="h-4 w-4" /> Try Again
            </Button>
            <Button onClick={this.handleGoHome} variant="outline" className="gap-2">
              <Home className="h-4 w-4" /> Go to Home
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
