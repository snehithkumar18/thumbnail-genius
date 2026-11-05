import { Zap } from "lucide-react";
import { Link } from "react-router-dom";

const Footer = () => {
  return (
    <footer className="border-t border-border py-12 bg-background">
      <div className="container mx-auto px-4">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-primary fill-primary" />
            <span className="font-heading font-bold text-foreground">Thumbly</span>
            <span className="text-muted-foreground text-sm ml-2">AI thumbnails that get clicks</span>
          </div>

          <div className="flex items-center gap-6 flex-wrap justify-center text-sm text-muted-foreground">
            <Link to="/#features" className="hover:text-foreground transition-colors">Features</Link>
            <Link to="/pricing" className="hover:text-foreground transition-colors">Pricing</Link>
            <Link to="/gallery" className="hover:text-foreground transition-colors">Gallery</Link>
            <Link to="/waitlist" className="hover:text-foreground transition-colors">Waitlist</Link>
            <a href="mailto:support@thumbly.app" className="hover:text-foreground transition-colors">Contact</a>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-border flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">Made with ❤️ for Creators Worldwide 🌍</p>
          <p className="text-sm text-muted-foreground">© {new Date().getFullYear()} Thumbly. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
