import { useEffect, useRef } from "react";

/**
 * 10 strictly curated medical outline icons.
 * Clean, clinical, refined vector illustration style.
 */
const MEDICAL_ICONS = [
  {
    name: "stethoscope",
    draw: (ctx, s) => {
      // Stethoscope
      ctx.beginPath();
      ctx.arc(0, -s * 0.12, s * 0.28, Math.PI * 0.15, Math.PI * 0.85, false);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, s * 0.16);
      ctx.lineTo(0, s * 0.32);
      ctx.stroke();

      // Chest piece
      ctx.beginPath();
      ctx.arc(s * 0.22, s * 0.32, s * 0.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fill();
    },
  },
  {
    name: "pill",
    draw: (ctx, s) => {
      // Capsule pill
      ctx.rotate(0.5);
      const w = s * 0.28;
      const h = s * 0.62;
      const r = w / 2;

      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, r);
      ctx.stroke();

      // Divider line
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      ctx.stroke();

      // Top fill
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h / 2, [r, r, 0, 0]);
      ctx.fill();
    },
  },
  {
    name: "cross",
    draw: (ctx, s) => {
      // Medical first-aid cross badge
      const cw = s * 0.18;
      const cl = s * 0.58;
      const r = s * 0.06;

      ctx.beginPath();
      ctx.roundRect(-cw / 2, -cl / 2, cw, cl, r);
      ctx.roundRect(-cl / 2, -cw / 2, cl, cw, r);
      ctx.stroke();
      ctx.fill();
    },
  },
  {
    name: "hospital",
    draw: (ctx, s) => {
      // Hospital clinic building
      const w = s * 0.6;
      const h = s * 0.65;
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, s * 0.08);
      ctx.stroke();

      // Clinic cross
      const cw = s * 0.12;
      const cl = s * 0.28;
      ctx.fillRect(-cw / 2, -cl / 2 - s * 0.06, cw, cl);
      ctx.fillRect(-cl / 2, -cw / 2 - s * 0.06, cl, cw);

      // Door
      ctx.strokeRect(-s * 0.11, h / 2 - s * 0.2, s * 0.22, s * 0.2);
    },
  },
  {
    name: "heart",
    draw: (ctx, s) => {
      // Cardiac pulse heart
      ctx.beginPath();
      ctx.moveTo(0, s * 0.3);
      ctx.bezierCurveTo(-s * 0.46, 0, -s * 0.42, -s * 0.38, 0, -s * 0.19);
      ctx.bezierCurveTo(s * 0.42, -s * 0.38, s * 0.46, 0, 0, s * 0.3);
      ctx.stroke();

      // ECG rhythm line
      ctx.beginPath();
      ctx.moveTo(-s * 0.22, 0);
      ctx.lineTo(-s * 0.08, 0);
      ctx.lineTo(0, -s * 0.16);
      ctx.lineTo(s * 0.08, s * 0.14);
      ctx.lineTo(s * 0.15, 0);
      ctx.lineTo(s * 0.22, 0);
      ctx.stroke();
    },
  },
  {
    name: "bandage",
    draw: (ctx, s) => {
      // Adhesive bandage
      ctx.rotate(-0.4);
      const w = s * 0.72;
      const h = s * 0.26;
      const r = h / 2;

      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, r);
      ctx.stroke();

      ctx.strokeRect(-s * 0.13, -h / 2, s * 0.26, h);
      ctx.beginPath();
      ctx.arc(-s * 0.04, 0, s * 0.025, 0, Math.PI * 2);
      ctx.arc(s * 0.04, 0, s * 0.025, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    name: "syringe",
    draw: (ctx, s) => {
      // Syringe
      ctx.rotate(0.75);
      const bw = s * 0.2;
      const bh = s * 0.52;
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);

      // Needle
      ctx.beginPath();
      ctx.moveTo(0, bh / 2);
      ctx.lineTo(0, bh / 2 + s * 0.28);
      ctx.stroke();

      // Plunger
      ctx.beginPath();
      ctx.moveTo(0, -bh / 2);
      ctx.lineTo(0, -bh / 2 - s * 0.22);
      ctx.moveTo(-bw * 0.65, -bh / 2 - s * 0.22);
      ctx.lineTo(bw * 0.65, -bh / 2 - s * 0.22);
      ctx.stroke();
    },
  },
  {
    name: "dna",
    draw: (ctx, s) => {
      // DNA helix
      ctx.rotate(0.25);
      for (let i = -2; i <= 2; i++) {
        const y = i * s * 0.14;
        const xOffset = Math.sin(i * 1.3) * s * 0.24;

        ctx.beginPath();
        ctx.arc(-xOffset, y, s * 0.06, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(xOffset, y, s * 0.06, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(-xOffset, y);
        ctx.lineTo(xOffset, y);
        ctx.stroke();
      }
    },
  },
  {
    name: "clipboard",
    draw: (ctx, s) => {
      // Clinical record clipboard
      const w = s * 0.52;
      const h = s * 0.68;
      ctx.strokeRect(-w / 2, -h / 2, w, h);

      // Top clip
      ctx.beginPath();
      ctx.roundRect(-s * 0.15, -h / 2 - s * 0.07, s * 0.3, s * 0.12, s * 0.04);
      ctx.stroke();
      ctx.fill();

      // Lines
      ctx.beginPath();
      ctx.moveTo(-w * 0.3, -h * 0.1);
      ctx.lineTo(w * 0.3, -h * 0.1);
      ctx.moveTo(-w * 0.3, h * 0.08);
      ctx.lineTo(w * 0.3, h * 0.08);
      ctx.moveTo(-w * 0.3, h * 0.24);
      ctx.lineTo(w * 0.1, h * 0.24);
      ctx.stroke();
    },
  },
  {
    name: "doctor",
    draw: (ctx, s) => {
      // Clinician
      ctx.beginPath();
      ctx.arc(0, -s * 0.18, s * 0.16, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, s * 0.32, s * 0.3, Math.PI * 1.15, Math.PI * 1.85, false);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, s * 0.11, Math.PI * 0.2, Math.PI * 0.8, false);
      ctx.stroke();
    },
  },
];

export default function MedicalParticleBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const isTouchDevice =
      "ontouchstart" in window || navigator.maxTouchPoints > 0;

    let mouse = { x: -1000, y: -1000, active: false };

    function handleMouseMove(e) {
      if (isTouchDevice) return;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    }

    function handleMouseLeave() {
      mouse.active = false;
      mouse.x = -1000;
      mouse.y = -1000;
    }

    function handleResize() {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      initParticles();
    }

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("mouseleave", handleMouseLeave);
    window.addEventListener("resize", handleResize);

    // Physics parameters for smooth, natural spring repulsion
    const REPULSION_RADIUS = 175;
    const REPULSION_FORCE = 65;
    const SPRING_FACTOR = 0.045;
    const DAMPING = 0.86;

    let particles = [];

    // 14 strictly perimeter-distributed positions leaving the central card zone completely open & legible
    const PERIMETER_POSITIONS = [
      // Left Atmosphere Wing (5 items)
      { x: 0.07, y: 0.14, layer: "foreground", icon: 0 },
      { x: 0.18, y: 0.28, layer: "middle", icon: 1 },
      { x: 0.06, y: 0.48, layer: "foreground", icon: 2 },
      { x: 0.17, y: 0.68, layer: "distant", icon: 3 },
      { x: 0.08, y: 0.86, layer: "middle", icon: 4 },

      // Right Atmosphere Wing (5 items)
      { x: 0.89, y: 0.15, layer: "foreground", icon: 5 },
      { x: 0.79, y: 0.32, layer: "distant", icon: 6 },
      { x: 0.92, y: 0.52, layer: "foreground", icon: 7 },
      { x: 0.81, y: 0.72, layer: "middle", icon: 8 },
      { x: 0.90, y: 0.86, layer: "foreground", icon: 9 },

      // Top Atmospheric Corners (2 items)
      { x: 0.28, y: 0.06, layer: "distant", icon: 2 },
      { x: 0.72, y: 0.06, layer: "middle", icon: 0 },

      // Bottom Atmospheric Corners (2 items)
      { x: 0.28, y: 0.93, layer: "distant", icon: 4 },
      { x: 0.72, y: 0.93, layer: "foreground", icon: 8 },
    ];

    function initParticles() {
      particles = [];
      const isMobile = width < 768;
      // On mobile: 6 subtle ambient particles; on desktop: 14 perimeter particles
      const selected = isMobile
        ? PERIMETER_POSITIONS.filter((_, idx) => idx % 2 === 0).slice(0, 6)
        : PERIMETER_POSITIONS;

      for (let i = 0; i < selected.length; i++) {
        const item = selected[i];
        const baseX = item.x * width;
        const baseY = item.y * height;
        const iconDef = MEDICAL_ICONS[item.icon % MEDICAL_ICONS.length];

        let size = 28;
        let opacity = 0.55;
        let strokeColor = "rgba(2, 132, 199, 0.85)"; // Sky blue
        let fillColor = "rgba(2, 132, 199, 0.12)";

        if (item.layer === "distant") {
          size = isMobile ? 18 : 22;
          opacity = 0.32;
          strokeColor = "rgba(56, 189, 248, 0.75)"; // Pale sky
          fillColor = "rgba(56, 189, 248, 0.08)";
        } else if (item.layer === "middle") {
          size = isMobile ? 22 : 27;
          opacity = 0.52;
          strokeColor = "rgba(13, 148, 136, 0.85)"; // Subtle teal
          fillColor = "rgba(13, 148, 136, 0.12)";
        } else {
          // Foreground interactive
          size = isMobile ? 26 : 33;
          opacity = 0.75;
          strokeColor = "rgba(2, 132, 199, 0.95)"; // Clinical blue
          fillColor = "rgba(2, 132, 199, 0.16)";
        }

        const phase = i * 0.7;
        const floatSpeed = 0.0006 + (i % 3) * 0.0002;
        const floatRadiusX = 8 + (i % 3) * 4;
        const floatRadiusY = 10 + (i % 3) * 4;

        particles.push({
          iconDef,
          layer: item.layer,
          strokeColor,
          fillColor,
          baseX,
          baseY,
          x: baseX,
          y: baseY,
          vx: 0,
          vy: 0,
          rotation: (i % 5 - 2) * 0.08,
          vRot: 0,
          size,
          opacity,
          phase,
          floatSpeed,
          floatRadiusX,
          floatRadiusY,
        });
      }
    }

    initParticles();

    let startTime = performance.now();

    function render(now) {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        // 1. Gentle ambient floating oscillation
        const ambientX =
          Math.sin(elapsed * p.floatSpeed + p.phase) * p.floatRadiusX;
        const ambientY =
          Math.cos(elapsed * p.floatSpeed * 1.1 + p.phase) * p.floatRadiusY;

        let targetX = p.baseX + ambientX;
        let targetY = p.baseY + ambientY;
        let targetRot = Math.sin(elapsed * 0.0004 + p.phase) * 0.1;

        // 2. Cursor repulsion physics (disabled on touch/mobile)
        if (!isTouchDevice && mouse.active) {
          const dx = p.x - mouse.x;
          const dy = p.y - mouse.y;
          const dist = Math.hypot(dx, dy);

          if (dist < REPULSION_RADIUS && dist > 0) {
            const factor = Math.pow(1 - dist / REPULSION_RADIUS, 1.4);
            const layerMultiplier =
              p.layer === "distant" ? 0.65 : p.layer === "middle" ? 0.9 : 1.15;
            const force = factor * REPULSION_FORCE * layerMultiplier;
            const angle = Math.atan2(dy, dx);

            targetX += Math.cos(angle) * force;
            targetY += Math.sin(angle) * force;

            // Delicate micro-rotation tilt response
            targetRot += Math.sin(angle) * factor * 0.3;
          }
        }

        // 3. Spring & Damping physics interpolation
        const ax = (targetX - p.x) * SPRING_FACTOR;
        const ay = (targetY - p.y) * SPRING_FACTOR;
        const aRot = (targetRot - p.rotation) * 0.05;

        p.vx = (p.vx + ax) * DAMPING;
        p.vy = (p.vy + ay) * DAMPING;
        p.vRot = (p.vRot + aRot) * 0.85;

        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vRot;

        // 4. Render crisp outline vector
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);

        ctx.globalAlpha = p.opacity;
        ctx.strokeStyle = p.strokeColor;
        ctx.fillStyle = p.fillColor;
        ctx.lineWidth = Math.max(1.8, p.size * 0.08);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // Subtle soft glow for depth
        ctx.shadowColor = p.strokeColor;
        ctx.shadowBlur = p.layer === "foreground" ? 10 : 5;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;

        p.iconDef.draw(ctx, p.size);

        ctx.restore();
      }

      animationFrameId = requestAnimationFrame(render);
    }

    animationFrameId = requestAnimationFrame(render);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseleave", handleMouseLeave);
      window.removeEventListener("resize", handleResize);
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden"
    />
  );
}
