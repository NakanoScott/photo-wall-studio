/**
 * Generates 6 high-resolution editorial sample photographs with diverse aspect ratios
 * inspired by minimalist Japanese urban & architectural photography (matching the reference wall).
 */

function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.94) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function addSubtleGrain(ctx, w, h, amount = 10) {
  // Fast lightweight film grain pattern on a small tiled canvas
  const tile = document.createElement('canvas');
  tile.width = 160;
  tile.height = 160;
  const tctx = tile.getContext('2d');
  const img = tctx.createImageData(160, 160);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = 128 + (Math.random() - 0.5) * amount * 2;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 20;
  }
  tctx.putImageData(img, 0, 0);
  const pat = ctx.createPattern(tile, 'repeat');
  ctx.save();
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

const SAMPLE_SCENES = [
  {
    name: '01_Tokyo_Steel_Tower.jpg',
    width: 1400,
    height: 2100, // 2:3 Portrait
    draw(ctx, w, h) {
      // Deep charcoal-teal twilight street below
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a1317');
      bg.addColorStop(0.65, '#132229');
      bg.addColorStop(1, '#1d2b30');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Perspective dark avenue lines
      ctx.strokeStyle = 'rgba(210, 225, 232, 0.22)';
      ctx.lineWidth = 4;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(w * 0.45 + i * 30, h * 0.25);
        ctx.lineTo(w * 0.1 + i * 240, h * 0.85);
        ctx.stroke();
      }

      // Building roof at bottom
      ctx.fillStyle = '#364446';
      ctx.fillRect(w * 0.08, h * 0.78, w * 0.82, h * 0.22);
      ctx.fillStyle = '#202b2d';
      ctx.fillRect(w * 0.11, h * 0.81, w * 0.76, h * 0.16);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let r = 0; r < 4; r++) {
        ctx.fillRect(w * 0.14, h * (0.84 + r * 0.03), w * 0.7, 6);
      }

      // Iconic vermilion red steel lattice truss sweeping across upper-right
      ctx.save();
      ctx.strokeStyle = '#d9381e';
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.moveTo(w * 0.88, 0);
      ctx.lineTo(w * 0.34, h * 0.78);
      ctx.moveTo(w * 1.15, h * 0.25);
      ctx.lineTo(w * 0.56, h * 0.78);
      ctx.stroke();

      ctx.strokeStyle = '#ff5938';
      ctx.lineWidth = 14;
      for (let t = 0; t <= 1; t += 0.12) {
        const x1 = w * (0.88 - 0.54 * t);
        const y1 = h * (0.78 * t);
        const x2 = w * (1.15 - 0.59 * t);
        const y2 = h * (0.25 + 0.53 * t);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        const nx1 = w * (0.88 - 0.54 * (t + 0.12));
        const ny1 = h * (0.78 * (t + 0.12));
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(nx1, ny1);
        ctx.stroke();
      }
      ctx.restore();
    },
  },
  {
    name: '02_Station_Passage.jpg',
    width: 1920,
    height: 1440, // 4:3 Landscape
    draw(ctx, w, h) {
      // Sunlit concrete architectural underpass
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#cfd8e3');
      sky.addColorStop(0.5, '#e8e4da');
      sky.addColorStop(1, '#d3c9b7');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Glass tower background
      ctx.fillStyle = '#7e93ab';
      ctx.fillRect(w * 0.18, 0, w * 0.64, h * 0.55);
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 3;
      for (let x = w * 0.2; x < w * 0.82; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h * 0.55);
        ctx.stroke();
      }

      // Warm cream stairwells left and right
      ctx.fillStyle = '#ddd2bd';
      ctx.fillRect(0, h * 0.35, w * 0.34, h * 0.65);
      ctx.fillRect(w * 0.66, h * 0.35, w * 0.34, h * 0.65);
      ctx.fillStyle = '#f2e8d2';
      ctx.fillRect(w * 0.08, h * 0.42, w * 0.18, h * 0.52);
      ctx.fillRect(w * 0.74, h * 0.42, w * 0.18, h * 0.52);

      // Central signboard pillar
      ctx.fillStyle = '#cfc3ad';
      ctx.fillRect(w * 0.43, h * 0.08, w * 0.14, h * 0.92);
      ctx.fillStyle = '#f5f0e1';
      ctx.fillRect(w * 0.445, h * 0.32, w * 0.11, h * 0.44);
      ctx.fillStyle = '#2d4d6b';
      ctx.fillRect(w * 0.445, h * 0.32, w * 0.11, h * 0.06);
      ctx.fillStyle = '#b4432f';
      ctx.fillRect(w * 0.465, h * 0.43, w * 0.07, h * 0.04);
      ctx.fillStyle = '#537a5a';
      ctx.fillRect(w * 0.465, h * 0.51, w * 0.07, h * 0.14);
    },
  },
  {
    name: '03_Shinjuku_BlueHour.jpg',
    width: 2100,
    height: 1400, // 3:2 Wide Landscape
    draw(ctx, w, h) {
      // Deep cobalt blue hour sky
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#0f2b5c');
      sky.addColorStop(0.55, '#1d3c6a');
      sky.addColorStop(1, '#10151d');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Urban skyline towers with glowing neon signs
      const buildings = [
        { x: 0.02, w: 0.13, y: 0.05, c: '#1a2433' },
        { x: 0.15, w: 0.11, y: 0.08, c: '#1f2836' },
        { x: 0.27, w: 0.12, y: 0.22, c: '#232e3f' },
        { x: 0.40, w: 0.13, y: 0.18, c: '#1a2330' },
        { x: 0.55, w: 0.14, y: 0.12, c: '#212d3d' },
        { x: 0.71, w: 0.15, y: 0.04, c: '#15202e' },
        { x: 0.87, w: 0.12, y: 0.08, c: '#1d2a3a' },
      ];
      for (const b of buildings) {
        ctx.fillStyle = b.c;
        ctx.fillRect(w * b.x, h * b.y, w * b.w, h * (0.72 - b.y));
      }

      // Vivid neon signboards
      const signs = [
        [0.16, 0.12, 0.09, 0.24, '#f59e0b'],
        [0.29, 0.25, 0.08, 0.18, '#ef4444'],
        [0.42, 0.24, 0.09, 0.2, '#38bdf8'],
        [0.57, 0.19, 0.08, 0.26, '#fb7185'],
        [0.73, 0.1, 0.1, 0.22, '#0ea5e9'],
        [0.21, 0.39, 0.07, 0.16, '#22c55e'],
      ];
      for (const [x, y, sw, sh, col] of signs) {
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = 40;
        ctx.fillStyle = col;
        ctx.fillRect(w * x, h * y, w * sw, h * sh);
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fillRect(w * (x + 0.015), h * (y + 0.03), w * (sw - 0.03), h * 0.025);
        ctx.fillRect(w * (x + 0.015), h * (y + 0.08), w * (sw - 0.03), h * 0.025);
        ctx.restore();
      }

      // Elevated railway bridge + green train
      ctx.fillStyle = '#18242c';
      ctx.fillRect(0, h * 0.62, w, h * 0.11);
      ctx.fillStyle = '#84cc16';
      ctx.fillRect(w * 0.26, h * 0.635, w * 0.42, h * 0.045);

      // Asphalt avenue with warm headlights & red taillights
      ctx.fillStyle = '#141820';
      ctx.fillRect(0, h * 0.73, w, h * 0.27);
      ctx.fillStyle = 'rgba(255, 220, 140, 0.85)';
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(w * (0.28 + i * 0.05), h * (0.82 + (i % 3) * 0.04), 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(248, 60, 60, 0.9)';
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(w * (0.52 + i * 0.05), h * (0.81 + (i % 2) * 0.05), 9, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  },
  {
    name: '04_Azure_Pendant_Lamp.jpg',
    width: 1600,
    height: 1600, // 1:1 Square
    draw(ctx, w, h) {
      // Pure luminous Japanese cerulean sky gradient
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#009be0');
      sky.addColorStop(0.55, '#29bef0');
      sky.addColorStop(1, '#79defa');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Minimalist white architectural bracket arm
      ctx.fillStyle = '#eef4f8';
      ctx.fillRect(0, h * 0.36, w * 0.48, h * 0.036);
      ctx.fillRect(w * 0.46, h * 0.22, w * 0.022, h * 0.2);

      // Curved diagonal strut
      ctx.strokeStyle = '#dde7ef';
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.49);
      ctx.lineTo(w * 0.33, h * 0.38);
      ctx.stroke();

      // Pendant dome & glass diffuser
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(w * 0.47, h * 0.47, w * 0.16, h * 0.065, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.ellipse(w * 0.47, h * 0.475, w * 0.16, h * 0.042, 0, 0, Math.PI * 2);
      ctx.fill();

      // Warm cream globe
      const globe = ctx.createRadialGradient(w * 0.45, h * 0.52, 10, w * 0.47, h * 0.54, w * 0.1);
      globe.addColorStop(0, '#ffffff');
      globe.addColorStop(0.65, '#e6e2da');
      globe.addColorStop(1, '#94a3b8');
      ctx.fillStyle = globe;
      ctx.beginPath();
      ctx.arc(w * 0.47, h * 0.54, w * 0.088, 0, Math.PI * 2);
      ctx.fill();

      // Delicate wire cage
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.85)';
      ctx.lineWidth = 5;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.ellipse(w * 0.47, h * 0.54, w * (0.035 + Math.abs(i) * 0.035), h * 0.105, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
  },
  {
    name: '05_Crimson_Torii_Corridor.jpg',
    width: 1500,
    height: 1450, // Near Square
    draw(ctx, w, h) {
      // Deep atmospheric shrine interior
      ctx.fillStyle = '#120c0c';
      ctx.fillRect(0, 0, w, h);

      // Stone pathway receding into perspective
      const pathGrad = ctx.createLinearGradient(0, h * 0.55, 0, h);
      pathGrad.addColorStop(0, '#1e1f22');
      pathGrad.addColorStop(1, '#4c4e54');
      ctx.fillStyle = pathGrad;
      ctx.beginPath();
      ctx.moveTo(w * 0.46, h * 0.56);
      ctx.lineTo(w * 0.58, h * 0.56);
      ctx.lineTo(w * 0.92, h);
      ctx.lineTo(w * 0.18, h);
      ctx.closePath();
      ctx.fill();

      // Perspective series of deep vermilion torii gates & banners
      for (let i = 0; i < 10; i++) {
        const t = i / 9;
        const scale = 1 - t * 0.68;
        const leftX = w * (0.04 + t * 0.4);
        const rightX = w * (0.94 - t * 0.36);
        const topY = h * (0.02 + t * 0.42);
        const botY = h * (0.96 - t * 0.36);
        const pillarW = Math.max(12, 68 * scale);

        const shade = Math.round(165 - t * 115);
        ctx.fillStyle = `rgb(${shade}, ${Math.round(shade * 0.14)}, ${Math.round(shade * 0.12)})`;
        ctx.fillRect(leftX, topY, pillarW, botY - topY);
        ctx.fillRect(rightX - pillarW, topY, pillarW, botY - topY);
        ctx.fillRect(leftX - pillarW * 0.3, topY, rightX - leftX + pillarW * 0.6, pillarW * 0.72);

        // White calligraphy accents on left banners
        if (i < 5) {
          ctx.fillStyle = `rgba(245, 240, 230, ${0.75 - i * 0.12})`;
          ctx.fillRect(leftX + pillarW * 0.34, topY + pillarW * 1.2, pillarW * 0.32, (botY - topY) * 0.42);
        }
      }
    },
  },
  {
    name: '06_Golden_Tower_Night.jpg',
    width: 1400,
    height: 2050, // Tall Portrait
    draw(ctx, w, h) {
      // Midnight indigo sky
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#070b14');
      sky.addColorStop(0.62, '#0e1726');
      sky.addColorStop(1, '#121821');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Warm ambient glow behind illuminated tower
      const glow = ctx.createRadialGradient(w * 0.54, h * 0.56, 30, w * 0.54, h * 0.56, w * 0.48);
      glow.addColorStop(0, 'rgba(255, 165, 50, 0.36)');
      glow.addColorStop(0.5, 'rgba(230, 100, 25, 0.12)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // Illuminated golden-orange tower silhouette
      ctx.save();
      const cx = w * 0.54;
      const topY = h * 0.12;
      const baseY = h * 0.86;

      ctx.strokeStyle = '#ff9d2e';
      ctx.shadowColor = '#ff7b00';
      ctx.shadowBlur = 24;
      ctx.lineWidth = 10;

      // Spire
      ctx.beginPath();
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx, h * 0.36);
      ctx.stroke();

      // Tower curved legs
      ctx.beginPath();
      ctx.moveTo(cx - 10, h * 0.32);
      ctx.quadraticCurveTo(cx - 48, h * 0.62, cx - w * 0.18, baseY);
      ctx.moveTo(cx + 10, h * 0.32);
      ctx.quadraticCurveTo(cx + 48, h * 0.62, cx + w * 0.18, baseY);
      ctx.stroke();

      // Observation decks
      ctx.fillStyle = '#ffcf70';
      ctx.fillRect(cx - 32, h * 0.37, 64, 18);
      ctx.fillRect(cx - 68, h * 0.56, 136, 34);

      // Lattice crossbars
      ctx.lineWidth = 5;
      for (let i = 0; i < 12; i++) {
        const y = h * (0.38 + i * 0.038);
        const spread = 16 + Math.pow(i / 11, 1.7) * (w * 0.16);
        ctx.beginPath();
        ctx.moveTo(cx - spread, y);
        ctx.lineTo(cx + spread, y);
        ctx.stroke();
      }
      ctx.restore();

      // Foreground city lights bokeh
      for (let i = 0; i < 240; i++) {
        const bx = Math.random() * w;
        const by = h * (0.64 + Math.random() * 0.36);
        const r = 1.5 + Math.random() * 4;
        const colors = ['#ffe4a0', '#ffffff', '#7dd3fc', '#fb923c', '#f87171'];
        ctx.fillStyle = colors[i % colors.length];
        ctx.globalAlpha = 0.4 + Math.random() * 0.55;
        ctx.fillRect(bx, by, r * 1.4, r);
      }
      ctx.globalAlpha = 1;
    },
  },
];

export async function generateSampleFiles() {
  const files = [];
  for (const scene of SAMPLE_SCENES) {
    const canvas = document.createElement('canvas');
    canvas.width = scene.width;
    canvas.height = scene.height;
    const ctx = canvas.getContext('2d');
    scene.draw(ctx, scene.width, scene.height);
    addSubtleGrain(ctx, scene.width, scene.height, 12);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
    const file = new File([blob], scene.name, { type: 'image/jpeg' });
    files.push(file);
  }
  return files;
}
