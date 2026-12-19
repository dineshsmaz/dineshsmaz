import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import subsetFont from "subset-font";
import * as simpleIcons from "simple-icons";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outputDir = resolve(here, "cards");
const config = JSON.parse(await readFile(resolve(here, "config.json"), "utf8"));
const dataPath = resolve(here, "data/github.json");
const storedData = await readData(dataPath);
const data = storedData?.login === config.githubUsername ? storedData : null;
const sample = !data;
const stats = data ?? makeSampleData();
const languagePercentages = getLanguagePercentages(stats.languages);
const streakStats = getStreaks(stats.days);
const fontPath = resolve(root, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2");

const themes = {
  light: {
    card: "#FBF3EC",
    border: "#EAD3CC",
    text: "#1E0B0C",
    secondary: "#7A5E5A",
    accent: "#E1141A",
    empty: "#F1E2DD",
    squares: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
    face: ["#6D090E", "#9A0B10", "#C20D14", "#E1141A", "#EB4E50", "#F08A80", "#F7C6BF"]
  },
  dark: {
    card: "#140A0B",
    border: "#2E1A1C",
    text: "#FBF3EC",
    secondary: "#A98F8B",
    accent: "#FF5A5E",
    empty: "#24100F",
    squares: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    face: ["#24100F", "#5A0D12", "#7A1116", "#9A1218", "#C91820", "#E1141A", "#FF5A5E"]
  }
};

if (!/^[A-Za-z ]{1,8}$/.test(config.shortName)) {
  throw new Error("profile/config.json shortName must contain 1–8 ASCII letters or spaces.");
}

await mkdir(outputDir, { recursive: true });

const cardJobs = [
  ["header", 1280, 420, (theme) => headerCard(theme)],
  ["about", 1280, 340, (theme) => aboutCard(theme)],
  ["stack", 1280, 280, (theme) => stackCard(theme)],
  ["stats", 630, 390, (theme) => statsCard(theme)],
  ["languages", 630, 390, (theme) => languagesCard(theme)],
  ["streak", 1280, 270, (theme) => streakCard(theme)],
  ["projects-heading", 1280, 150, (theme) => projectsHeadingCard(theme)],
  ...config.projects.map((project, index) => [
    `project-${index + 1}`,
    630,
    290,
    (theme) => projectCard(theme, project, index)
  ]),
  ...config.links.map((link, index) => [
    `link-${index + 1}`,
    290,
    110,
    (theme) => linkCard(theme, link, index)
  ]),
  ["footer", 1280, 150, (theme) => footerCard(theme)]
];

for (const [name, width, height, render] of cardJobs) {
  for (const theme of ["light", "dark"]) {
    const body = await render(theme);
    const svg = svgDocument(name, theme, width, height, body, await fontBase64(body));
    await writeFile(resolve(outputDir, `${name}-${theme}.svg`), svg);
  }
}

await writeFile(resolve(root, "README.md"), buildReadme());
await writeFile(resolve(here, "preview.html"), buildPreview());
console.log(`Rendered ${cardJobs.length * 2} SVG cards and README.md${sample ? " (sample GitHub data)" : ""}.`);

async function readData(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function makeSampleData() {
  const end = new Date();
  const days = [];
  let state = 0x5eed1234;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  for (let index = 364; index >= 0; index -= 1) {
    const date = new Date(end);
    date.setUTCDate(date.getUTCDate() - index);
    const chance = random();
    const contributionCount = chance > 0.79 ? 1 + Math.floor(random() * 8) : 0;
    days.push({
      date: date.toISOString().slice(0, 10),
      weekday: date.getUTCDay(),
      contributionCount
    });
  }

  return {
    commits: 124,
    pullRequests: 18,
    issues: 9,
    stars: 47,
    repositories: 12,
    totalContributions: days.reduce((sum, day) => sum + day.contributionCount, 0),
    days,
    languages: [
      { name: "TypeScript", size: 46, color: "#3178c6" },
      { name: "JavaScript", size: 27, color: "#f1e05a" },
      { name: "Python", size: 14, color: "#3572A5" },
      { name: "CSS", size: 8, color: "#663399" },
      { name: "HTML", size: 5, color: "#e34c26" }
    ]
  };
}

function getLanguagePercentages(languages) {
  const total = languages.reduce((sum, language) => sum + language.size, 0);
  if (!total) return [];
  const entries = languages
    .map((language) => ({
      ...language,
      percent: (language.size / total) * 100
    }))
    .sort((a, b) => b.size - a.size);
  const rounded = entries.map((language) => ({
    ...language,
    whole: Math.floor(language.percent)
  }));
  let remaining = 100 - rounded.reduce((sum, language) => sum + language.whole, 0);
  for (const language of [...rounded].sort((a, b) => (b.percent % 1) - (a.percent % 1))) {
    if (remaining <= 0) break;
    language.whole += 1;
    remaining -= 1;
  }
  return rounded.filter((language) => language.whole > 0);
}

function getStreaks(days) {
  let current = 0;
  let longest = 0;
  let run = 0;
  let runStart = "";
  let longestStart = "";
  let longestEnd = "";
  let lastActiveDate = "";

  for (let index = 0; index < days.length; index += 1) {
    const day = days[index];
    if (day.contributionCount > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      lastActiveDate = day.date;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const currentEnd = lastActiveDate === today || lastActiveDate === yesterday;
  if (currentEnd) {
    for (let index = days.length - 1; index >= 0 && days[index].contributionCount > 0; index -= 1) {
      current += 1;
    }
  }
  return {
    current,
    longest,
    longestStart,
    longestEnd,
    currentEndDate: currentEnd ? lastActiveDate : ""
  };
}

function svgDocument(name, themeName, width, height, body, font) {
  const theme = themes[themeName];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(titleFor(name))}</title>
  <desc id="description">${escapeXml(descriptionFor(name))}</desc>
  <style>
    @font-face { font-family: "JetBrains Mono"; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 400; }
    * { box-sizing: border-box; }
    text { font-family: "JetBrains Mono", monospace; }
    .card { fill: ${theme.card}; stroke: ${theme.border}; stroke-width: 2; }
    .title { fill: ${theme.text}; font-size: 24px; font-weight: 700; }
    .body { fill: ${theme.text}; font-size: 17px; }
    .small { fill: ${theme.secondary}; font-size: 13px; }
    .muted { fill: ${theme.secondary}; }
    .accent { fill: ${theme.accent}; }
    .pixel, .animated { transform-box: fill-box; transform-origin: center; animation: cycle 12s ease-in-out infinite; animation-delay: var(--d, 0ms); }
    .flip { transform-box: fill-box; transform-origin: center; animation: flip 12s ease-in-out infinite; animation-delay: var(--d, 0ms); }
    .drop { transform-box: fill-box; transform-origin: center bottom; animation: drop 12s ease-in-out infinite; animation-delay: var(--d, 0ms); }
    .branch { animation: branch 12s ease-in-out infinite; }
    .sweep { animation: sweep 12s ease-in-out infinite; }
    @keyframes cycle { 0%, 77% { opacity: 1; transform: scale(1); } 79%, 82% { opacity: .08; transform: scale(.72); } 100% { opacity: 1; transform: scale(1); } }
    @keyframes flip { 0%, 76% { transform: perspective(300px) rotateY(0deg); } 82% { transform: perspective(300px) rotateY(90deg); } 100% { transform: perspective(300px) rotateY(360deg); } }
    @keyframes drop { 0%, 77% { transform: translateY(0); } 82% { transform: translateY(-42px); } 100% { transform: translateY(0); } }
    @keyframes branch { 0%, 77% { stroke-dashoffset: 0; } 79%, 82% { stroke-dashoffset: 180; } 100% { stroke-dashoffset: 0; } }
    @keyframes sweep { 0%, 75% { transform: translateX(-600px); opacity: 0; } 80% { opacity: .25; } 92%, 100% { transform: translateX(600px); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transform: none !important; } }
  </style>
  ${body}
</svg>
`;
}

function shell(theme, width, height, title, rightLabel = "") {
  const fill = themes[theme];
  return `<rect class="card" x="1" y="1" width="${width - 2}" height="${height - 2}" rx="22"/>
<text class="title" x="42" y="54">${escapeXml(title)}</text>${rightLabel ? `<text class="small" text-anchor="end" x="${width - 42}" y="52">${escapeXml(rightLabel)}</text>` : ""}`;
}

async function headerCard(theme) {
  const colors = themes[theme];
  const { data: pixels, info } = await sharp(resolve(root, config.photo))
    .resize(40, 40, { fit: "cover", position: "attention" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixelRects = [];
  const size = 8;
  for (let y = 0; y < 40; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      const luminance = pixels[y * info.width + x];
      if (luminance < 20) continue;
      const shade = Math.min(6, Math.floor((luminance / 256) * 7));
      const delay = Math.round(((y * 40 + x) / 1600) * 1200);
      pixelRects.push(`<rect class="pixel" style="--d:${delay}ms" x="${58 + x * size}" y="${78 + y * size}" width="6.5" height="6.5" rx="1.5" fill="${colors.face[shade]}"/>`);
    }
  }

  const glyphs = pixelName(config.shortName);
  const pixelsPerGlyph = glyphs.flatMap((column, x) =>
    column.map((row, y) => row ? `<rect class="pixel" style="--d:${x * 28}ms" x="${520 + x * 13}" y="${102 + y * 13}" width="10" height="10" rx="2" fill="${colors.accent}"/>` : "")
  ).join("");
  const columns = glyphs.length;
  const background = [];
  let seed = hashSeed(config.githubUsername);
  for (let y = 0; y < 7; y += 1) {
    for (let x = 0; x < 50; x += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const on = (seed >>> 28) < 4;
      if (on) background.push(`<rect x="${510 + x * 13}" y="${88 + y * 13}" width="8" height="8" rx="2" fill="${colors.empty}" opacity=".72"/>`);
    }
  }
  const sweepWidth = Math.max(100, columns * 13 + 36);
  return `${shell(theme, 1280, 420, "01 / PROFILE")}
<rect x="50" y="70" width="336" height="336" rx="16" fill="${colors.empty}"/>
${pixelRects.join("")}
<text class="small" x="430" y="130">HELLO, I'M</text>
${background.join("")}
${pixelsPerGlyph}
<rect class="sweep" x="500" y="80" width="${sweepWidth}" height="112" fill="${colors.accent}" opacity=".12"/>
<text class="body" x="520" y="252">${escapeXml(config.role)}</text>
<text class="small" x="520" y="292">⌖  ${escapeXml(config.location)}</text>
<text class="small" x="520" y="356">github.com/${escapeXml(config.githubUsername)}</text>
<text class="small" x="1238" y="390" text-anchor="end">${escapeXml(config.githubUsername.toUpperCase())}</text>`;
}

function aboutCard(theme) {
  const colors = themes[theme];
  const rows = config.about.map((entry, index) => {
    const hash = createHash("sha1").update(entry.message).digest("hex").slice(0, 7);
    const y = 116 + index * 54;
    const head = index === 0 ? " (HEAD -> main)" : "";
    return `<rect class="pixel" style="--d:${index * 100}ms" x="94" y="${y - 11}" width="12" height="12" rx="2" fill="${colors.accent}"/>
<text class="small" x="128" y="${y}">* ${hash}</text>
<text class="body" x="245" y="${y}">${escapeXml(entry.message)}${head}</text>
<text class="small" text-anchor="end" x="1210" y="${y}">${escapeXml(entry.date)}</text>`;
  }).join("");
  return `${shell(theme, 1280, 340, "02 / ABOUT", "git log --graph --oneline")}
<path class="branch" d="M100 112 V${116 + (config.about.length - 1) * 54}" stroke="${colors.border}" stroke-width="3" stroke-linecap="round" stroke-dasharray="180 180"/>
${rows}`;
}

function stackCard(theme) {
  const colors = themes[theme];
  const tileWidth = 137;
  const startX = 46;
  const startY = 89;
  const tiles = config.stack.slice(0, 16).map((tool, index) => {
    const row = Math.floor(index / 8);
    const col = index % 8;
    const x = startX + col * 148;
    const y = startY + row * 84;
    const path = simpleIconPath(tool.slug);
    const iconSvg = path
      ? `<path d="${path}" fill="${colors.accent}"/>`
      : `<path d="M8 20h20M14 12l-6 8 6 8M22 12l6 8-6 8" fill="none" stroke="${colors.accent}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    return `<g class="flip" style="--d:${index * 110}ms">
<rect x="${x}" y="${y}" width="${tileWidth}" height="68" rx="12" fill="${colors.empty}"/>
<svg x="${x + 20}" y="${y + 17}" width="32" height="32" viewBox="0 0 24 24">${iconSvg}</svg>
<text class="small" font-size="11" x="${x + 52}" y="${y + 41}">${escapeXml(tool.name)}</text></g>`;
  }).join("");
  return `${shell(theme, 1280, 280, "03 / STACK", "tools I reach for")}
${tiles}`;
}

function statsCard(theme) {
  const colors = themes[theme];
  const metrics = [
    ["Commits", stats.commits],
    ["Pull requests", stats.pullRequests],
    ["Issues", stats.issues],
    ["Stars", stats.stars],
    ["Repositories", stats.repositories]
  ];
  const baseY = 322;
  const towerWidth = 54;
  const gap = 62;
  const bars = metrics.map(([label, count], index) => {
    const x = 46 + index * (towerWidth + gap);
    const height = Math.round(38 + Math.log10(Math.max(0, count) + 1) * 43);
    const blocks = Math.ceil(height / 18);
    const rectangles = Array.from({ length: blocks }, (_, block) => {
      const y = baseY - (block + 1) * 18;
      return `<rect class="drop" style="--d:${index * 170 + block * 80}ms" x="${x}" y="${y}" width="${towerWidth}" height="14" rx="3" fill="${colors.squares[Math.min(4, Math.floor((block / Math.max(1, blocks - 1)) * 4))]}"/>`;
    }).join("");
    return `${rectangles}<text class="body" text-anchor="middle" x="${x + towerWidth / 2}" y="${baseY - height - 14}">${formatNumber(count)}</text>
<text class="small" text-anchor="middle" x="${x + towerWidth / 2}" y="${baseY + 28}">${escapeXml(label)}</text>`;
  }).join("");
  return `${shell(theme, 630, 390, "04 / STATS", sample ? "Sample data" : `updated ${formatDate(stats.fetchedAt)}`)}
<line x1="42" y1="${baseY}" x2="588" y2="${baseY}" stroke="${colors.border}" stroke-width="2"/>
${bars}`;
}

function languagesCard(theme) {
  const colors = themes[theme];
  const entries = languagePercentages.length ? languagePercentages : [{ name: "No language data", whole: 100, color: colors.accent }];
  const cells = [];
  let index = 0;
  for (const language of entries) {
    for (let count = 0; count < language.whole; count += 1) {
      const x = 42 + (index % 10) * 27;
      const y = 92 + Math.floor(index / 10) * 27;
      const color = colors.squares[2 + (entries.findIndex((entry) => entry.name === language.name) % 3)];
      cells.push(`<rect class="pixel" style="--d:${index * 14}ms" x="${x}" y="${y}" width="19" height="19" rx="4" fill="${color}"/>`);
      index += 1;
    }
  }
  const legend = entries.slice(0, 5).map((language, item) => {
    const x = 340 + (item % 2) * 137;
    const y = 112 + Math.floor(item / 2) * 58;
    return `<circle cx="${x}" cy="${y - 5}" r="5" fill="${colors.squares[2 + (item % 3)]}"/>
<text class="small" x="${x + 14}" y="${y}">${escapeXml(shorten(language.name, 14))}</text>
<text class="body" x="${x + 14}" y="${y + 21}">${language.whole}%</text>`;
  }).join("");
  return `${shell(theme, 630, 390, "05 / LANGUAGES", sample ? "Sample data" : "repo language bytes")}
${cells.join("")}
${legend}
<text class="small" x="42" y="371">100 squares · 1% each</text>`;
}

function streakCard(theme) {
  const colors = themes[theme];
  const days = stats.days.slice(-371);
  const pad = Math.max(0, 371 - days.length);
  const normalized = [...Array(pad).fill(null), ...days];
  const longestDays = new Set();
  if (streakStats.longestStart && streakStats.longestEnd) {
    for (const day of days) {
      if (day.date >= streakStats.longestStart && day.date <= streakStats.longestEnd) longestDays.add(day.date);
    }
  }
  const streakDays = [...longestDays].sort();
  const streakDelays = new Map(streakDays.map((date, index) => [
    date,
    Math.round(index * 1200 / Math.max(1, streakDays.length - 1))
  ]));
  const cells = normalized.map((day, index) => {
    const x = 42 + Math.floor(index / 7) * 14;
    const y = 92 + (index % 7) * 14;
    const level = day ? Math.min(4, Math.ceil(day.contributionCount / 3)) : 0;
    const fill = day && longestDays.has(day.date) ? colors.accent : colors.squares[level];
    const delay = day && streakDelays.has(day.date)
      ? streakDelays.get(day.date)
      : Math.floor((index / Math.max(1, normalized.length)) * 1200);
    return `<rect class="pixel" style="--d:${delay}ms" x="${x}" y="${y}" width="10" height="10" rx="2" fill="${fill}"/>`;
  }).join("");
  const latest = stats.days.at(-1)?.date ?? "";
  const longestRange = streakStats.longest
    ? `${formatDate(streakStats.longestStart)} — ${formatDate(streakStats.longestEnd)}`
    : "No recorded streak";
  const currentRange = streakStats.currentEndDate
    ? `through ${formatDate(streakStats.currentEndDate)}`
    : "not active today";
  return `${shell(theme, 1280, 270, "06 / STREAK", sample ? "Sample data" : `last 365 days · ${escapeXml(latest)}`)}
${cells}
<text class="body" x="850" y="112">TOTAL CONTRIBUTIONS</text>
<text class="title" x="850" y="148">${formatNumber(stats.totalContributions)}</text>
<text class="small" x="850" y="180">CURRENT STREAK</text>
<text class="body" x="850" y="208">${streakStats.current} days · ${escapeXml(currentRange)}</text>
<text class="small" x="850" y="238">LONGEST · ${streakStats.longest} days · ${escapeXml(longestRange)}</text>`;
}

function projectsHeadingCard(theme) {
  return `${shell(theme, 1280, 150, "07 / SELECTED PROJECTS", "four things worth a closer look")}
<text class="body" x="44" y="100">Small, focused projects — each card opens its repository.</text>`;
}

function projectCard(theme, project, index) {
  const colors = themes[theme];
  const languageColor = languageColorFor(project.language, colors);
  const tags = project.tags.slice(0, 3).map((tag, item) =>
    `<rect x="${46 + item * 143}" y="213" width="130" height="30" rx="15" fill="${colors.empty}"/>
<text class="small" text-anchor="middle" x="${111 + item * 143}" y="233">${escapeXml(shorten(tag, 16))}</text>`
  ).join("");
  return `${shell(theme, 630, 290, `PROJECT / 0${index + 1}`)}
<text class="title" x="46" y="111">${escapeXml(shorten(project.name, 30))}</text>
<text class="body" x="46" y="150">${escapeXml(shorten(project.description, 52))}</text>
<circle cx="53" cy="181" r="6" fill="${languageColor}"/>
<text class="small" x="68" y="186">${escapeXml(project.language)}</text>
${tags}`;
}

function linkCard(theme, link, index) {
  const colors = themes[theme];
  const path = simpleIconPath(link.slug);
  const iconSvg = path
    ? `<path d="${path}" fill="${colors.accent}"/>`
    : link.slug === "linkedin"
      ? `<path d="M4 3h16v18H4z M8 10v7 M8 7v.1 M12 17v-7m0 3c0-3 5-3 5 0v4" fill="none" stroke="${colors.accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M3 6h18v12H3z M3 7l9 7 9-7" fill="none" stroke="${colors.accent}" stroke-width="1.8" stroke-linejoin="round"/>`;
  return `${shell(theme, 290, 110, `LINK / 0${index + 1}`)}
<svg x="35" y="57" width="24" height="24" viewBox="0 0 24 24">${iconSvg}</svg>
<text class="body" x="72" y="76">${escapeXml(link.name)}</text>
<text class="small" x="245" y="76" text-anchor="end">↗</text>`;
}

function footerCard(theme) {
  const colors = themes[theme];
  const squares = Array.from({ length: 28 }, (_, index) =>
    `<rect class="pixel" style="--d:${index * 38}ms" x="${48 + index * 28}" y="84" width="19" height="19" rx="4" fill="${colors.squares[Math.min(4, Math.floor(index / 6) + 1)]}"/>`
  ).join("");
  return `${shell(theme, 1280, 150, "09 / SHIP IT")}
<text class="body" x="48" y="80">git push origin main</text>
${squares.replaceAll('y="84"', 'y="94"')}
<text class="body" x="48" y="132">Everything up-to-date</text>
<text class="small" x="1230" y="132" text-anchor="end">one square at a time</text>`;
}

function pixelName(name) {
  const letters = {
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
    H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
    X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"]
  };
  return [...name.toUpperCase().slice(0, 8)].flatMap((character, characterIndex) => {
    const matrix = letters[character] ?? letters.E;
    return Array.from({ length: 5 }, (_, column) => matrix.map((row) => row[column] === "1"));
  });
}

function simpleIconPath(slug) {
  const icon = Object.values(simpleIcons).find((candidate) => candidate.slug === slug);
  return icon?.path ?? "";
}

function hashSeed(value) {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

function languageColorFor(language, colors) {
  return colors.accent;
}

function buildReadme() {
  const image = (name, alt, width = "100%") =>
    `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${escapeXml(alt)}"></picture>`;
  const linked = (url, name, alt, width = "100%") =>
    `<a href="${safeHref(url)}">${image(name, alt, width)}</a>`;
  const pairRow = (left, right) => `<table><tbody><tr><td width="49%">${left}</td><td width="49%">${right}</td></tr></tbody></table>`;
  const projectRows = [];
  for (let index = 0; index < config.projects.length; index += 2) {
    const left = config.projects[index];
    const right = config.projects[index + 1];
    if (!right) {
      projectRows.push(`<table><tbody><tr><td width="49%">${linked(left.url, `project-${index + 1}`, `${left.name} project card`)}</td><td width="49%"></td></tr></tbody></table>`);
    } else {
      projectRows.push(pairRow(
        linked(left.url, `project-${index + 1}`, `${left.name} project card`),
        linked(right.url, `project-${index + 2}`, `${right.name} project card`)
      ));
    }
  }
  const linkCards = config.links.map((link, index) =>
    linked(link.url, `link-${index + 1}`, `${link.name} profile link`, "100%")
  );
  const linksRow = `<table><tbody><tr>${linkCards.map((card) => `<td width="23%">${card}</td>`).join("")}</tr></tbody></table>`;

  return `<!-- Generated by profile/render.mjs. Edit profile/config.json, then run npm run build. -->
${image("header", `${config.shortName} profile header`)}

${image("about", "About and recent commit messages")}

${image("stack", "Technology stack")}

${pairRow(image("stats", "GitHub activity statistics"), image("languages", "Repository language breakdown"))}

${image("streak", "Full-year contribution graph and streaks")}

${image("projects-heading", "Selected projects")}

${projectRows.join("\n\n")}

${linksRow}

${image("footer", "Git push progress footer")}
`;
}

function buildPreview() {
  const names = [
    ["header", "Profile header"], ["about", "About log"], ["stack", "Stack"],
    ["stats", "Stats"], ["languages", "Languages"], ["streak", "Streak"],
    ["projects-heading", "Projects heading"], ...config.projects.map((project, index) => [`project-${index + 1}`, project.name]),
    ...config.links.map((link, index) => [`link-${index + 1}`, link.name]), ["footer", "Footer"]
  ];
  const panels = ["light", "dark"].map((theme) => `
    <section class="theme ${theme}">
      <h1>${theme === "light" ? "Light" : "Dark"} mode · README width 1280px</h1>
      <div class="page">${names.map(([name, label]) => `<img class="${name.startsWith("link-") ? "link" : name.startsWith("project-") || ["stats", "languages"].includes(name) ? "half" : "full"}" src="cards/${name}-${theme}.svg" alt="${escapeAttribute(label)}">`).join("")}</div>
    </section>`).join("");
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">
<title>Profile cards preview</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px; background: #e8e0dc; color: #1e0b0c; font: 14px system-ui, sans-serif; }
  main { display: grid; grid-template-columns: minmax(0, 1312px); gap: 24px; align-items: start; }
  .theme { width: 100%; min-width: 0; padding: 16px; border-radius: 16px; background: #fbf3ec; overflow: hidden; }
  .theme.dark { background: #140a0b; color: #fbf3ec; }
  h1 { margin: 0 0 12px; font: 600 15px system-ui, sans-serif; }
  .page { display: grid; width: 1280px; max-width: 100%; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .page .full { grid-column: span 4; }
  .page .half { grid-column: span 2; }
  .page .link { grid-column: span 1; width: 94.5%; justify-self: start; }
  img { display: block; width: 100%; height: auto; }
</style>
<main>${panels}</main></html>`;
}

async function fontBase64(svgBody) {
  const text = svgBody.replace(/<[^>]*>/g, "").replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'");
  const source = await readFile(fontPath);
  const subset = await subsetFont(source, text, { targetFormat: "woff2" });
  return subset.toString("base64");
}

function titleFor(name) {
  return name.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function descriptionFor(name) {
  return `${titleFor(name)} animated SVG profile card for ${config.githubUsername}.`;
}

function escapeXml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function escapeAttribute(value) {
  return escapeXml(value);
}

function safeHref(value) {
  const url = new URL(value);
  if (!["https:", "mailto:"].includes(url.protocol)) {
    throw new Error(`Unsupported profile link protocol: ${url.protocol}`);
  }
  return escapeAttribute(value);
}
function formatNumber(number) {
  return Number(number).toLocaleString("en-US");
}

function formatDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function shorten(value, limit) {
  const text = String(value);
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}
