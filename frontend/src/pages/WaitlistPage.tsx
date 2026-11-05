import { useState, useEffect, useRef, useCallback } from "react";
import "./WaitlistPage.css";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "@/integrations/supabase/client";
import {
  Sparkles, Zap, Check, ArrowRight, ChevronDown,
  Wand2, Layers, RefreshCw, Type, BarChart3, Palette,
  Image as ImageIcon, Users, Star, Play, MousePointerClick,
  ScanSearch, FileImage, TextCursorInput, Monitor, Globe, ShieldCheck, Flame
} from "lucide-react";

/* ─── Reusable Before / After Slider ─── */
interface SliderProps {
  beforeSrc: string;
  afterSrc: string;
  beforeAlt?: string;
  afterAlt?: string;
  beforeLabel?: string;
  afterLabel?: string;
}

const BeforeAfterSlider = ({
  beforeSrc,
  afterSrc,
  beforeAlt = "Before",
  afterAlt = "After",
  beforeLabel = "RAW INPUT",
  afterLabel = "AI VIRAL 4K",
}: SliderProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [sliderPos, setSliderPos] = useState(50);
  const dragging = useRef(false);

  const handleMove = useCallback((clientX: number) => {
    if (!containerRef.current || !dragging.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    setSliderPos((x / rect.width) * 100);
  }, []);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX);
    const onTouchMove = (e: TouchEvent) => handleMove(e.touches[0].clientX);
    const onUp = () => { dragging.current = false; };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("touchmove", onTouchMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchend", onUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchend", onUp);
    };
  }, [handleMove]);

  return (
    <div
      ref={containerRef}
      className="wl-comparison-container"
      onMouseDown={() => { dragging.current = true; }}
      onTouchStart={() => { dragging.current = true; }}
    >
      {/* After (full background) */}
      <img src={afterSrc} alt={afterAlt} className="wl-comparison-img" draggable={false} />
      {/* Before (clipped) */}
      <div className="wl-comparison-before" style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}>
        <img src={beforeSrc} alt={beforeAlt} className="wl-comparison-img" draggable={false} />
        <span className="wl-comparison-label wl-comparison-label--before">{beforeLabel}</span>
      </div>
      <span className="wl-comparison-label wl-comparison-label--after" style={{ right: 16 }}>{afterLabel}</span>
      {/* Slider handle */}
      <div className="wl-comparison-slider" style={{ left: `${sliderPos}%` }}>
        <div className="wl-comparison-line" />
        <div className="wl-comparison-handle">
          <MousePointerClick className="w-4 h-4 text-white" />
        </div>
      </div>
    </div>
  );
};

/* ─── Animated Counter ─── */
const AnimatedCounter = ({ target, suffix = "" }: { target: number; suffix?: string }) => {
  const [count, setCount] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  const started = useRef(false);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !started.current) {
          started.current = true;
          let start = 0;
          const duration = 2000;
          const step = (timestamp: number) => {
            if (!start) start = timestamp;
            const progress = Math.min((timestamp - start) / duration, 1);
            setCount(Math.floor(progress * target));
            if (progress < 1) requestAnimationFrame(step);
            else setCount(target);
          };
          requestAnimationFrame(step);
        }
      },
      { threshold: 0.3 }
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [target]);

  return <span ref={ref}>{count}{suffix}</span>;
};

const WaitlistPage = () => {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [country, setCountry] = useState("United States");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [waitlistCount, setWaitlistCount] = useState(247);
  const formRef = useRef<HTMLDivElement>(null);

  // Force clean white background on root html & body while visiting waitlist
  useEffect(() => {
    const root = document.documentElement;
    const hadDark = root.classList.contains("dark");
    root.classList.remove("dark");
    const origBg = document.body.style.backgroundColor;
    const origColor = document.body.style.color;
    document.body.style.backgroundColor = "#FFFFFF";
    document.body.style.color = "#0F172A";

    return () => {
      if (hadDark) root.classList.add("dark");
      document.body.style.backgroundColor = origBg;
      document.body.style.color = origColor;
    };
  }, []);

  const scrollToForm = () => {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setStatus("loading");
    setErrorMsg("");

    try {
      let { error } = await supabase.from("waitlist").insert({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        whatsapp_number: whatsapp.trim() || null,
        country: country.trim() || null,
      });

      // Defensive fallback if country column hasn't been migrated to cloud DB yet
      if (error && (error.message?.toLowerCase().includes("country") || error.code === "PGRST204" || error.code === "42703")) {
        const retry = await supabase.from("waitlist").insert({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          whatsapp_number: whatsapp.trim() || null,
        });
        error = retry.error;
      }

      if (error) {
        if (error.code === "23505") {
          setErrorMsg("You're already on the VIP waitlist! 🎉");
          setStatus("error");
        } else {
          setErrorMsg("Something went wrong. Please try again.");
          setStatus("error");
        }
        return;
      }

      setStatus("success");
      setWaitlistCount((c) => c + 1);
    } catch {
      setErrorMsg("Network error. Please try again.");
      setStatus("error");
    }
  };

  const showcaseThumbnails = [
    {
      src: "/hero-thumb-train.jpg",
      tag: "SCRIPT TO THUMBNAIL",
      title: "100 Hours In Abandoned Subway",
      ctr: "14.8% CTR",
      color: "#FF4A22"
    },
    {
      src: "/waitlist/smart_layer_frame_at_16s.jpg",
      tag: "SMART LAYER EDITOR",
      title: "1-Click Neon Cyberpunk Swap",
      ctr: "16.4% CTR",
      color: "#8B5CF6"
    },
    {
      src: "/trends/mrbeast.png",
      tag: "HIGH ENERGY MRBEAST",
      title: "Surviving 7 Days In The Arctic",
      ctr: "Top 1% Viral",
      color: "#F59E0B"
    },
    {
      src: "/waitlist/faceswap-after.png",
      tag: "CREATOR FACE LOCK",
      title: "Biometric Identity Preserved",
      ctr: "Zero AI Distortion",
      color: "#10B981"
    }
  ];

  const features = [
    { icon: Wand2, title: "Script to Thumbnail", desc: "Paste your raw transcript. The AI extracts climax moments and generates 3 high-CTR concepts in 10s." },
    { icon: Layers, title: "Smart Layer Editor", desc: "Automatically separates your thumbnail into editable text, person cutout, and background layers." },
    { icon: Users, title: "Face Lock & Identity", desc: "Lock your authentic face and facial expressions onto generated backgrounds without plastic distortions." },
    { icon: RefreshCw, title: "Recreate from URL", desc: "Paste any viral YouTube link to decode and recreate its exact lighting, framing, and layout." },
    { icon: Type, title: "Canva-Style Typography", desc: "Double-click any headline, pick viral fonts (Luckiest Guy, Impact, Bebas Neue), and add sticker outlines." },
    { icon: Globe, title: "Multi-Language Auto Translation", desc: "Auto-translate text overlays to Hindi, Spanish, or Tamil with native authentic scripts." },
    { icon: BarChart3, title: "YouTube Feed Simulator", desc: "Live preview how your thumbnail competes against MrBeast and top creators on mobile and desktop." },
    { icon: ImageIcon, title: "4K Ultra-Sharp Export", desc: "Export crisp, uncompressed 2K/4K PNGs that maintain razor-sharp clarity on retina displays." },
  ];

  return (
    <div className="wl-page" style={{ backgroundColor: "#FFFFFF", color: "#0F172A", minHeight: "100vh" }}>
      {/* ─── Navbar ─── */}
      <nav className="wl-nav">
        <div className="wl-nav-inner">
          <div className="wl-logo">
            <span className="wl-logo-text">THUMB</span>
            <span className="wl-logo-accent">LY</span>
            <span className="wl-logo-bolt">⚡</span>
          </div>
          <div className="wl-nav-right">
            <span className="wl-nav-badge">🚀 Early Beta Access</span>
            <button onClick={scrollToForm} className="wl-nav-cta">
              Join Waitlist <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </nav>

      {/* ─── Clean White Hero Section ─── */}
      <section className="wl-hero">
        <div className="dot-grid-bg" />

        <div className="wl-hero-content">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="wl-hero-badge"
          >
            <span className="wl-badge-dot" />
            <span>🚀 EARLY ACCESS · BE THE FIRST TO TRY</span>
          </motion.div>

          <motion.h1
            className="wl-hero-title"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.1 }}
          >
            Turn Your Video Script Into <br className="wl-hide-mobile" />
            <span className="wl-gradient-text">3 Viral YouTube Thumbnails</span> <br className="wl-hide-mobile" />
            In Ten Seconds.
          </motion.h1>

          <motion.p
            className="wl-hero-sub"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
          >
            Stop wasting 4 hours in Photoshop. Automatic climax hook extraction, Face Lock identity preservation, and 1-click Smart Layer editing built exclusively for YouTubers.
          </motion.p>

          {/* ══════════════════════════════════════════════════════════════════
              BIG CENTERED JOIN WAITLIST FORM (RIGHT IN THE MIDDLE OF HERO)
              ══════════════════════════════════════════════════════════════════ */}
          <div ref={formRef} className="wl-center-form-wrapper">
            <motion.div
              className="wl-form-card"
              initial={{ opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.7, delay: 0.3 }}
            >
              <div className="wl-form-glow" />

              <AnimatePresence mode="wait">
                {status === "success" ? (
                  <motion.div
                    key="success"
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="wl-form-success"
                  >
                    <div className="wl-success-check">
                      <Check className="w-10 h-10 text-white" />
                    </div>
                    <h3 className="wl-success-title">You're On The Waitlist! 🎉</h3>
                    <p className="wl-success-desc">
                      We've reserved your spot. We'll send your invite link via Email & WhatsApp as soon as doors open so you can try it first!
                    </p>
                    <div className="wl-success-position">
                      <span className="wl-success-number">#{waitlistCount}</span>
                      <span className="wl-success-label">Your Priority Position</span>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div key="form" exit={{ opacity: 0 }}>
                    <div className="wl-form-header">
                      <div className="wl-form-header-badge">
                        <Zap className="w-4 h-4 text-purple-600 fill-purple-600" />
                        <span>EARLY ACCESS WAITLIST</span>
                      </div>
                      <h2 className="wl-form-title">Want To Try It First?</h2>
                      <p className="wl-form-desc">
                        Join the waitlist to get early access and be among the first creators to test Thumbly.
                      </p>
                    </div>

                    {/* Early Access callout banner */}
                    <div className="wl-vip-perk">
                      <div className="wl-vip-perk-header">
                        <span className="wl-vip-badge">🚀 Priority Access</span>
                        <span className="wl-vip-tag">FIRST BATCH</span>
                      </div>
                      <p className="wl-vip-text">
                        If you want to try it first, join the waitlist below. We are rolling out access in batches to early creators.
                      </p>
                    </div>

                    <form onSubmit={handleSubmit} className="wl-form">
                      <div className="wl-form-grid">
                        <div className="wl-input-group">
                          <label htmlFor="wl-name" className="wl-label">Your Name</label>
                          <input
                            id="wl-name"
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="e.g. Alex Rivera"
                            className="wl-input"
                            required
                          />
                        </div>

                        <div className="wl-input-group">
                          <label htmlFor="wl-email" className="wl-label">Email Address</label>
                          <input
                            id="wl-email"
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="you@example.com"
                            className="wl-input"
                            required
                          />
                        </div>
                      </div>

                      <div className="wl-form-grid">
                        <div className="wl-input-group">
                          <label htmlFor="wl-whatsapp" className="wl-label">
                            Mobile / WhatsApp Number <span className="wl-optional">(for instant launch invite)</span>
                          </label>
                          <input
                            id="wl-whatsapp"
                            type="tel"
                            value={whatsapp}
                            onChange={(e) => setWhatsapp(e.target.value)}
                            placeholder="+1 (555) 000-0000 or +91 98765 43210"
                            className="wl-input"
                          />
                        </div>

                        <div className="wl-input-group">
                          <label htmlFor="wl-country" className="wl-label">Your Country</label>
                          <select
                            id="wl-country"
                            value={country}
                            onChange={(e) => setCountry(e.target.value)}
                            className="wl-input wl-select"
                          >
                            <option value="United States">🇺🇸 United States</option>
                            <option value="India">🇮🇳 India</option>
                            <option value="United Kingdom">🇬🇧 United Kingdom</option>
                            <option value="Canada">🇨🇦 Canada</option>
                            <option value="Australia">🇦🇺 Australia</option>
                            <option value="Germany">🇩🇪 Germany</option>
                            <option value="France">🇫🇷 France</option>
                            <option value="Brazil">🇧🇷 Brazil</option>
                            <option value="Netherlands">🇳🇱 Netherlands</option>
                            <option value="Spain">🇪🇸 Spain</option>
                            <option value="Italy">🇮🇹 Italy</option>
                            <option value="Japan">🇯🇵 Japan</option>
                            <option value="Singapore">🇸🇬 Singapore</option>
                            <option value="United Arab Emirates">🇦🇪 United Arab Emirates</option>
                            <option value="Other">🌍 Other / International</option>
                          </select>
                        </div>
                      </div>

                      {errorMsg && (
                        <motion.p
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="wl-error"
                        >
                          {errorMsg}
                        </motion.p>
                      )}

                      <button
                        type="submit"
                        disabled={status === "loading"}
                        className="wl-submit-btn"
                      >
                        {status === "loading" ? (
                          <span className="wl-spinner" />
                        ) : (
                          <>
                            <Sparkles className="w-5 h-5" />
                            <span>JOIN THE WAITLIST — GET EARLY ACCESS</span>
                            <ArrowRight className="w-5 h-5" />
                          </>
                        )}
                      </button>

                      <div className="wl-privacy-row">
                        <div className="wl-privacy-item">
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          <span>100% Free · No credit card</span>
                        </div>
                        <div className="wl-privacy-item">
                          <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                          <span>{waitlistCount} creators registered</span>
                        </div>
                      </div>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>

        </div>
      </section>

      {/* ─── Fresh Generated Thumbnails Gallery Showcase ─── */}
      <section id="showcase" className="wl-gallery-section">
        <div className="wl-section-inner">
          <div className="wl-section-header">
            <span className="wl-section-tag">🔥 REAL GENERATIONS</span>
            <h2 className="wl-section-title">
              Thumbnails That Command <span className="wl-gradient-text">Massive Click-Through</span>
            </h2>
            <p className="wl-section-desc">
              Every thumbnail below was rendered directly with Thumbly's Script-to-Thumbnail engine and Smart Layer Editor in under 10 seconds.
            </p>
          </div>

          <div className="wl-gallery-grid">
            {showcaseThumbnails.map((item, idx) => (
              <motion.div
                key={idx}
                className="wl-thumb-card"
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: idx * 0.1 }}
              >
                <div className="wl-thumb-img-wrap">
                  <img src={item.src} alt={item.title} className="wl-thumb-img" loading="lazy" />
                  <div className="wl-thumb-overlay">
                    <span className="wl-thumb-badge" style={{ backgroundColor: item.color }}>
                      {item.tag}
                    </span>
                    <span className="wl-thumb-ctr">{item.ctr}</span>
                  </div>
                </div>
                <div className="wl-thumb-info">
                  <h4 className="wl-thumb-title">{item.title}</h4>
                  <span className="wl-thumb-sub">Generated in 8.4s · 4K Resolution</span>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Before / After Slider ─── */}
      <section className="wl-comparison-section">
        <div className="wl-section-inner">
          <motion.div
            className="wl-section-header"
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
          >
            <span className="wl-section-tag">✨ BEFORE & AFTER</span>
            <h2 className="wl-section-title">
              From Raw Screenshot to <span className="wl-gradient-text">Top 1% Click Magnet</span>
            </h2>
            <p className="wl-section-desc">
              Drag the interactive slider to see how Thumbly enhances lighting, removes noise, and adds high-contrast typography.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.7, delay: 0.2 }}
          >
            <BeforeAfterSlider
              beforeSrc="/waitlist/before.png"
              afterSrc="/waitlist/after.png"
              beforeLabel="RAW CAMERA FRAME"
              afterLabel="THUMBLY 4K VIRAL"
            />
          </motion.div>
        </div>
      </section>

      {/* ─── Star Feature: Smart Editor Deep Dive ─── */}
      <section className="wl-showcase">
        <div className="wl-section-inner">
          <motion.div
            className="wl-section-header"
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
          >
            <span className="wl-section-tag">🎨 THE SMART LAYER CANVAS</span>
            <h2 className="wl-section-title">
              Like Canva and Midjourney Had a Baby, <br />
              <span className="wl-gradient-text">Built Exclusively for YouTube</span>
            </h2>
            <p className="wl-section-desc">
              Auto-detect text, creator faces, and backgrounds separately. Swap your background, edit text inline with MrBeast fonts, and nudge layers with sub-pixel precision.
            </p>
          </motion.div>

          <div className="wl-smart-showcase-box">
            <img 
              src="/waitlist/smart_layer_frame_at_4s.jpg" 
              alt="Thumbly Smart Layer Editor" 
              className="wl-smart-hero-img"
            />
            <div className="wl-smart-badges-row">
              <span className="wl-smart-badge">⚡ 1-Click Layer Separation</span>
              <span className="wl-smart-badge">🔤 Double-Click Inline Typography</span>
              <span className="wl-smart-badge">🖼️ Instant AI Background Swap</span>
              <span className="wl-smart-badge">📱 Mobile Sub-Pixel Nudge Arrows</span>
            </div>
          </div>
        </div>
      </section>

      {/* ─── Core Features Grid ─── */}
      <section className="wl-features-section">
        <div className="wl-section-inner">
          <div className="wl-section-header">
            <span className="wl-section-tag">⚡ FULL FEATURE ARSENAL</span>
            <h2 className="wl-section-title">
              Everything You Need to <span className="wl-gradient-text">Dominate the Browse Feed</span>
            </h2>
            <p className="wl-section-desc">
              All the tools previously locked behind expensive design agencies, accessible in one unified creator suite.
            </p>
          </div>

          <div className="wl-features-grid">
            {features.map((f, i) => (
              <motion.div
                key={f.title}
                className="wl-feature-card"
                initial={{ opacity: 0, y: 25 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: i * 0.06 }}
              >
                <div className="wl-feature-icon-wrap">
                  <f.icon className="w-6 h-6 text-purple-600" />
                </div>
                <h3 className="wl-feature-title">{f.title}</h3>
                <p className="wl-feature-desc">{f.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Final Bottom Call to Action ─── */}
      <section className="wl-bottom-cta">
        <div className="wl-section-inner">
          <div className="wl-bottom-cta-card">
            <span className="wl-vip-badge">EARLY BETA ACCESS</span>
            <h2 className="wl-bottom-title">
              Want to Try It Before Everyone Else?
            </h2>
            <p className="wl-bottom-desc">
              Join our creator waitlist today. We'll send you an invitation as soon as the next batch opens up.
            </p>
            <button onClick={scrollToForm} className="wl-cta-primary wl-btn-large">
              <Sparkles className="w-5 h-5" />
              <span>JOIN THE WAITLIST ➔</span>
            </button>
            <span className="wl-bottom-subtext">No spam. Only high-CTR thumbnails.</span>
          </div>
        </div>
      </section>

      {/* ─── Footer ─── */}
      <footer className="wl-footer">
        <div className="wl-footer-inner">
          <div className="wl-logo">
            <span className="wl-logo-text">THUMB</span>
            <span className="wl-logo-accent">LY</span>
            <span className="wl-logo-bolt">⚡</span>
          </div>
          <p className="wl-footer-copy">© 2026 Thumbly Inc. The AI Thumbnail & Motion Graphics Studio.</p>
        </div>
      </footer>
    </div>
  );
};

export default WaitlistPage;
