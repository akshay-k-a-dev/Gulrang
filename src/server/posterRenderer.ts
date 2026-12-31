import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PublicPosterData, ResultTemplate } from '../shared/types.ts';
import { AppError } from './errors.ts';

const execFileAsync = promisify(execFile);

export const LOCAL_RESULT_TEMPLATE_PATH = path.resolve(process.cwd(), 'Result_Template.png');

/**
 * Python Pillow compositor script executed with JSON on stdin and PNG bytes on stdout.
 * Preserves the exact original resolution of the official template image and never
 * writes generated posters to disk.
 */
const PILLOW_RENDER_SCRIPT = `
import io, json, sys
from PIL import Image, ImageDraw, ImageFont

payload = json.loads(sys.stdin.read())
template_path = payload.get("templatePath")
template_bytes_b64 = payload.get("templateBytesB64")

if template_bytes_b64:
    import base64
    img = Image.open(io.BytesIO(base64.b64decode(template_bytes_b64))).convert("RGBA")
else:
    img = Image.open(template_path).convert("RGBA")

W, H = img.size
overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
draw = ImageDraw.Draw(overlay)

def load_font(candidates, size):
    for p in candidates:
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            continue
    return ImageFont.load_default()

SERIF_BOLD = [
    "/usr/share/fonts/liberation/LiberationSerif-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
]
SANS_BOLD = [
    "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
SANS_REG = [
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

def wrap_text(text, font, max_w):
    words = text.split()
    if not words:
        return [""]
    lines = []
    cur = words[0]
    for w in words[1:]:
        test = cur + " " + w
        if draw.textlength(test, font=font) <= max_w:
            cur = test
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    return lines

def hex_to_rgba(hex_color, alpha=255):
    h = hex_color.lstrip("#")
    if len(h) == 6:
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), alpha)
    return (28, 25, 23, alpha)

sx = W / 2438.0
sy = H / 2975.0
left_x = int(170 * sx)
title_max_w = int(1620 * sx)
body_max_w = int(1240 * sx)

poster = payload["poster"]
layout = payload.get("layout") or {}
fields = layout.get("fields") or {}

# Header: Official Result label + Item Name + Stage/Type meta
y = int(850 * sy)
f_kicker = load_font(SANS_BOLD, max(16, int(34 * sy)))
draw.text((left_x, y), "OFFICIAL RESULT", font=f_kicker, fill=(146, 64, 14, 255))
y += int(56 * sy)

title_cfg = fields.get("eventTitle") or {}
title_size = int((title_cfg.get("fontSize") or 92) * sy)
title_color = hex_to_rgba(title_cfg.get("color") or "#1E3A8A")
f_title = load_font(SERIF_BOLD, max(28, title_size))
title_lines = wrap_text(poster["eventName"], f_title, title_max_w)
for line in title_lines:
    draw.text((left_x, y), line, font=f_title, fill=title_color)
    y += int(title_size * 1.15)

y += int(8 * sy)
meta_text = f"{poster['stageType'].upper()}  •  {poster['participationType'].upper()} ITEM"
f_meta = load_font(SANS_BOLD, max(16, int(30 * sy)))
draw.text((left_x, y), meta_text, font=f_meta, fill=(87, 83, 78, 255))
y += int(56 * sy)

# Subtle bronze divider
draw.line([(left_x, y), (left_x + int(980 * sx), y)], fill=(180, 120, 48, 170), width=max(2, int(4 * sy)))
y += int(54 * sy)

# Placements in strict 1st, 2nd, 3rd order
placements = poster.get("placements") or []
max_bottom_y = int(2460 * sy)

BADGE_STYLES = {
    1: ((180, 120, 24, 255), (255, 251, 235, 255)),   # Gold/Bronze
    2: ((71, 85, 105, 255), (248, 250, 252, 255)),    # Slate Silver
    3: ((146, 64, 14, 255), (255, 247, 237, 255)),    # Deep Copper
}

def compute_block_height(scale):
    f_badge = load_font(SANS_BOLD, max(18, int(40 * sy * scale)))
    f_item = load_font(SANS_BOLD, max(20, int(46 * sy * scale)))
    badge_w = int(128 * sx * scale)
    badge_h = int(68 * sy * scale)
    text_x_offset = badge_w + int(32 * sx * scale)
    text_max_w = max(240, body_max_w - text_x_offset)
    total = 0
    for p in placements:
        lines_count = 0
        for entry in p["entries"]:
            wrapped = wrap_text(entry["displayText"], f_item, text_max_w)
            lines_count += len(wrapped)
        entry_gap = int(14 * sy * scale) * max(0, len(p["entries"]) - 1)
        text_h = lines_count * int(46 * sy * scale * 1.28) + entry_gap
        total += max(badge_h, text_h) + int(46 * sy * scale)
    return total

scale = 1.0
available_h = max(300, max_bottom_y - y)
while scale > 0.55 and compute_block_height(scale) > available_h:
    scale -= 0.05

f_badge = load_font(SANS_BOLD, max(18, int(40 * sy * scale)))
f_item = load_font(SANS_BOLD, max(20, int(46 * sy * scale)))
badge_w = int(128 * sx * scale)
badge_h = int(68 * sy * scale)
text_x = left_x + badge_w + int(32 * sx * scale)
text_max_w = max(240, body_max_w - (badge_w + int(32 * sx * scale)))
line_step = int(46 * sy * scale * 1.28)
entry_gap = int(14 * sy * scale)
spot_gap = int(46 * sy * scale)

for p in placements:
    pos = int(p["position"])
    bg_col, fg_col = BADGE_STYLES.get(pos, ((30, 58, 138, 255), (255, 255, 255, 255)))
    draw.rounded_rectangle(
        [(left_x, y), (left_x + badge_w, y + badge_h)],
        radius=max(8, int(14 * sy * scale)),
        fill=bg_col,
    )
    label = p["positionLabel"]
    lw = draw.textlength(label, font=f_badge)
    bbox = draw.textbbox((0, 0), label, font=f_badge)
    lh = bbox[3] - bbox[1]
    draw.text(
        (left_x + (badge_w - lw) / 2, y + (badge_h - lh) / 2 - bbox[1]),
        label,
        font=f_badge,
        fill=fg_col,
    )

    cur_y = y + int(6 * sy * scale)
    for idx, entry in enumerate(p["entries"]):
        wrapped = wrap_text(entry["displayText"], f_item, text_max_w)
        for line in wrapped:
            draw.text((text_x, cur_y), line, font=f_item, fill=(28, 25, 23, 255))
            cur_y += line_step
        if idx < len(p["entries"]) - 1:
            cur_y += entry_gap

    block_h = max(badge_h, cur_y - y)
    y += block_h + spot_gap

composed = Image.alpha_composite(img, overlay).convert("RGB")
out = io.BytesIO()
composed.save(out, format="PNG", optimize=False)
sys.stdout.buffer.write(out.getvalue())
`;

export async function renderPosterPng(
  poster: PublicPosterData,
  template: ResultTemplate | null,
  templateBuffer?: Buffer | null,
): Promise<Buffer> {
  const payload: Record<string, unknown> = {
    poster,
    layout: template?.layoutConfig ?? null,
  };

  if (templateBuffer && templateBuffer.length > 0) {
    payload.templateBytesB64 = templateBuffer.toString('base64');
  } else {
    try {
      await fs.access(LOCAL_RESULT_TEMPLATE_PATH);
      payload.templatePath = LOCAL_RESULT_TEMPLATE_PATH;
    } catch {
      throw new AppError(500, 'TEMPLATE_ASSET_MISSING', 'Official Result_Template.png asset was not found on the server.');
    }
  }

  const child = execFileAsync('python3', ['-c', PILLOW_RENDER_SCRIPT], {
    encoding: 'buffer',
    maxBuffer: 25 * 1024 * 1024,
  });
  child.child.stdin?.write(JSON.stringify(payload));
  child.child.stdin?.end();
  const { stdout } = await child;
  return stdout;
}
