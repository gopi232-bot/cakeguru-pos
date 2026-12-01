"""Builds the client documents in docs/manuals/*.md into PDFs in docs/manuals/pdf/.

    python docs/manuals/build.py

Markup: # chapter, ## section, ### subsection, paragraphs, "- " bullets ("  - " nested), "1. " steps,
| tables | (first row is the header), "> " notes, ``` code ```, **bold**, *italic*, `code`, [ ] tick box.
Front matter between --- lines sets title, subtitle, doc_id and audience. {{data_dictionary}}, {{api_list}}
and {{signoff: Role A; Role B}} are filled in at build time; the first two are read from the code itself.
"""
import json, re, sys
from datetime import date
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, CondPageBreak, Frame, KeepTogether, NextPageTemplate, PageBreak,
                                PageTemplate, Paragraph, Preformatted, Spacer, Table, TableStyle)
from reportlab.platypus.tableofcontents import TableOfContents

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / 'pdf'
FONTS = Path('C:/Windows/Fonts')

pdfmetrics.registerFont(TTFont('UI', FONTS / 'segoeui.ttf'))
pdfmetrics.registerFont(TTFont('UI-Bold', FONTS / 'segoeuib.ttf'))
pdfmetrics.registerFont(TTFont('UI-Italic', FONTS / 'segoeuii.ttf'))
pdfmetrics.registerFont(TTFont('UI-BoldItalic', FONTS / 'segoeuiz.ttf'))
pdfmetrics.registerFont(TTFont('UI-Semi', FONTS / 'seguisb.ttf'))
pdfmetrics.registerFont(TTFont('Sym', FONTS / 'seguisym.ttf'))
pdfmetrics.registerFont(TTFont('Mono', FONTS / 'consola.ttf'))
pdfmetrics.registerFontFamily('UI', normal='UI', bold='UI-Bold', italic='UI-Italic', boldItalic='UI-BoldItalic')

BRAND = colors.HexColor('#005954')
INK = colors.HexColor('#1d2b29')
MUTED = colors.HexColor('#66766f')
LINE = colors.HexColor('#e3ded0')
SOFT = colors.HexColor('#f6f3ea')
NOTE = colors.HexColor('#eef5f2')

st = {
    'body': ParagraphStyle('body', fontName='UI', fontSize=9.6, leading=14, textColor=INK, spaceAfter=6),
    'h1': ParagraphStyle('h1', fontName='UI-Bold', fontSize=19, leading=24, textColor=BRAND, spaceBefore=4, spaceAfter=10),
    'h2': ParagraphStyle('h2', fontName='UI-Semi', fontSize=13.5, leading=18, textColor=INK, spaceBefore=12, spaceAfter=5),
    'h3': ParagraphStyle('h3', fontName='UI-Bold', fontSize=10.5, leading=14, textColor=INK, spaceBefore=8, spaceAfter=3),
    'bullet': ParagraphStyle('bullet', fontName='UI', fontSize=9.6, leading=13.6, textColor=INK, leftIndent=14, bulletIndent=3, spaceAfter=2.5),
    'bullet2': ParagraphStyle('bullet2', fontName='UI', fontSize=9.4, leading=13.2, textColor=INK, leftIndent=28, bulletIndent=17, spaceAfter=2),
    'cell': ParagraphStyle('cell', fontName='UI', fontSize=8.6, leading=11.6, textColor=INK),
    'cellh': ParagraphStyle('cellh', fontName='UI-Bold', fontSize=8.6, leading=11.6, textColor=colors.white),
    'note': ParagraphStyle('note', fontName='UI', fontSize=9.2, leading=13, textColor=INK),
    'code': ParagraphStyle('code', fontName='Mono', fontSize=8.4, leading=11.2, textColor=INK),
    'toc1': ParagraphStyle('toc1', fontName='UI-Semi', fontSize=10.5, leading=17, textColor=INK, leftIndent=0),
    'toc2': ParagraphStyle('toc2', fontName='UI', fontSize=9.4, leading=14, textColor=MUTED, leftIndent=16),
}

VERSION = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']
TODAY = date.today().strftime('%d %B %Y')


def inline(text):
    """Escape, then apply the small inline markup."""
    t = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    t = re.sub(r'`([^`]+)`', lambda m: f'<font name="Mono" size="8.6" color="#00443f">{m.group(1)}</font>', t)
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    t = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)', r'<i>\1</i>', t)
    t = t.replace('[ ]', '<font name="Sym" size="11">\u2610</font>').replace('[x]', '<font name="Sym" size="11">\u2611</font>')
    t = t.replace('{{version}}', VERSION).replace('{{date}}', TODAY)
    # Rating marks for comparison tables.
    t = (t.replace('{Y}', '<font name="Sym" color="#2e7d32">✔</font>').replace('{P}', '<font name="Sym" color="#c77700">◐</font>')
          .replace('{N}', '<font name="Sym" color="#c62828">✘</font>').replace('{U}', '<font color="#9a8a80">?</font>'))
    return t


def table(rows, widths=None, header=True):
    data = [[Paragraph(inline(c), st['cellh'] if header and i == 0 else st['cell']) for c in r] for i, r in enumerate(rows)]
    n = max(len(r) for r in rows)
    data = [r + [''] * (n - len(r)) for r in data]
    if widths is None:
        lens = [max(len(r[c]) if c < len(r) else 0 for r in rows) for c in range(n)]
        lens = [min(max(l, 13), 60) for l in lens]
        lens[0] = max(lens[0], 18)
        # A column left blank for handwriting gets a fair share of the width.
        blank = lambda c: sum(1 for r in rows[1:] if not (c < len(r) and r[c].strip())) >= 0.7 * (len(rows) - 1)
        lens = [max(l, 40) if header and len(rows) > 1 and blank(c) else l for c, l in enumerate(lens)]
        total = sum(lens)
        widths = [174 * mm * l / total for l in lens]
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0, hAlign='LEFT')
    style = [('GRID', (0, 0), (-1, -1), 0.5, LINE), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
             ('LEFTPADDING', (0, 0), (-1, -1), 5), ('RIGHTPADDING', (0, 0), (-1, -1), 5),
             ('TOPPADDING', (0, 0), (-1, -1), 3.5), ('BOTTOMPADDING', (0, 0), (-1, -1), 4)]
    # Rows left blank to fill in by hand get room to write.
    style += [('TOPPADDING', (0, i), (-1, i), 8) for i, r in enumerate(rows) if (i or not header) and len(r) > 1 and not any(c.strip() for c in r[1:])]
    style += [('BOTTOMPADDING', (0, i), (-1, i), 9) for i, r in enumerate(rows) if (i or not header) and len(r) > 1 and not any(c.strip() for c in r[1:])]
    if header:
        style += [('BACKGROUND', (0, 0), (-1, 0), BRAND)]
        style += [('BACKGROUND', (0, i), (-1, i), SOFT) for i in range(2, len(data), 2)]
    t.setStyle(TableStyle(style))
    return t


def note(text):
    t = Table([[Paragraph(inline(text), st['note'])]], colWidths=[174 * mm])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), NOTE), ('LINEBEFORE', (0, 0), (0, -1), 3, BRAND),
                           ('LEFTPADDING', (0, 0), (-1, -1), 9), ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 7)]))
    return t


def code_block(text):
    t = Table([[Preformatted(text, st['code'])]], colWidths=[174 * mm])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), SOFT), ('BOX', (0, 0), (-1, -1), 0.5, LINE),
                           ('LEFTPADDING', (0, 0), (-1, -1), 8), ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6)]))
    return t


def signoff(roles):
    rows = [['Role', 'Name', 'Signature', 'Date']] + [[r, '', '', ''] for r in roles]
    t = table(rows, [44 * mm, 50 * mm, 50 * mm, 30 * mm])
    t.setStyle(TableStyle([('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white]), ('TOPPADDING', (0, 1), (-1, -1), 14), ('BOTTOMPADDING', (0, 1), (-1, -1), 14)]))
    return t


# ---------- Reference sections read from the code ----------
TABLE_PURPOSE = {
    'settings': 'Shop-wide settings as key/value pairs', 'products': 'Items for sale, prices, stock, lead time, wholesale and online flags',
    'customers': 'Retail and wholesale customers, loyalty, credit terms', 'orders': 'Walk-in sales, future orders, quotes and wholesale orders',
    'order_items': 'Lines on an order, including cake and bundle details', 'payments': 'Money received or refunded against an order',
    'cake_templates': 'Custom-cake templates (round, sheet...)', 'cake_sizes': 'Sizes per template with price, servings and layers',
    'cake_selections': 'Pick lists: sponge, filling, frosting, decoration', 'cake_size_exclusions': 'Options a size does not offer',
    'standing_orders': 'Weekly wholesale quantities per address', 'departments': 'Production teams (Pastry, Cakes & Decorating...)',
    'product_departments': 'Which departments make which products', 'bundles': 'Packs, trays and hampers', 'bundle_groups': 'Choice groups inside a bundle',
    'bundle_group_items': 'Products allowed in a bundle group', 'seasons': 'Selling seasons for festive items', 'product_seasons': 'Products limited to a season',
    'closures': 'Closed dates', 'payment_requests': 'UPI payment links sent to customers', 'wholesale_menus': 'Wholesale price lists',
    'menu_items': 'Items and prices on a wholesale menu', 'customer_menus': 'Menus assigned to wholesale accounts', 'customer_addresses': 'Delivery addresses per account',
    'credits': 'Credit notes on invoices or accounts', 'users': 'Staff with roles, rights changes and hashed PINs', 'staff_audit': 'Every role and rights change with who made it', 'sessions': 'Staff sign-in sessions',
    'time_entries': 'Clock in/out and breaks', 'drawer_sessions': 'Cash drawer open/close (Z reports)', 'drawer_movements': 'Paid in / paid out',
    'saved_reports': 'Saved and scheduled reports', 'report_runs': 'Results of scheduled report runs', 'portal_users': 'Wholesale portal contacts',
    'portal_sessions': 'Portal sign-in sessions', 'devices': 'Trusted staff devices', 'device_codes': 'One-time device setup codes (hashed)',
}


def data_dictionary():
    src = (ROOT / 'server' / 'db.js').read_text(encoding='utf-8')
    out = []
    for m in re.finditer(r'CREATE TABLE IF NOT EXISTS (\w+)\s*\((.*?)\n\);', src, re.S):
        name, body = m.group(1), m.group(2)
        cols = []
        for line in body.split('\n'):
            line = line.strip().rstrip(',')
            cm = re.match(r'^([a-z_]+)\s+([A-Z]+)(.*)$', line)
            if cm and cm.group(1) not in ('primary', 'unique', 'foreign'):
                extra = cm.group(3)
                flags = []
                if 'PRIMARY KEY' in extra: flags.append('key')
                if 'REFERENCES' in extra: flags.append('→ ' + re.search(r'REFERENCES (\w+)', extra).group(1))
                if 'UNIQUE' in extra: flags.append('unique')
                cols.append(cm.group(1) + (f' ({", ".join(flags)})' if flags else ''))
        # Columns added later by migrations
        for am in re.finditer(rf"addColumn\('{name}',\s*'(\w+)'", src):
            if am.group(1) not in [c.split(' ')[0] for c in cols]:
                cols.append(am.group(1))
        out.append([f'**{name}**', TABLE_PURPOSE.get(name, ''), ', '.join(cols)])
    return [table([['Table', 'Holds', 'Columns']] + out, [32 * mm, 48 * mm, 94 * mm])]


def api_list():
    src = (ROOT / 'server' / 'index.js').read_text(encoding='utf-8')
    groups = {}
    for m in re.finditer(r"^app\.(get|post|put|patch|delete)\('(/[^']*)'", src, re.M):
        method, path = m.group(1).upper(), m.group(2)
        if path.startswith('/api/'):
            seg = path.split('/')[2]
        else:
            seg = 'public pages'
        groups.setdefault(seg, []).append(f'{method} {path}')
    rows = [['Area', 'Endpoints']]
    for seg in sorted(groups):
        rows.append([f'**{seg}**', ' · '.join(f'`{e}`' for e in groups[seg])])
    return [table(rows, [28 * mm, 146 * mm])]


# ---------- Markup → flowables ----------
def parse(md):
    fm = {}
    if md.startswith('---'):
        head, md = md[3:].split('\n---', 1)
        for line in head.strip().split('\n'):
            k, v = line.split(':', 1)
            fm[k.strip()] = v.strip()
    lines = md.strip('\n').split('\n')
    story, i, first_h1 = [], 0, True
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if not s:
            i += 1; continue
        if s.startswith('```'):
            j = i + 1; buf = []
            while not lines[j].strip().startswith('```'):
                buf.append(lines[j]); j += 1
            story.append(code_block('\n'.join(buf))); story.append(Spacer(1, 6)); i = j + 1; continue
        if s == '{{data_dictionary}}':
            story += data_dictionary(); i += 1; continue
        if s == '{{api_list}}':
            story += api_list(); i += 1; continue
        if s.startswith('{{signoff:'):
            story.append(signoff([r.strip() for r in s[10:-2].split(';')])); story.append(Spacer(1, 8)); i += 1; continue
        if s == '{{pagebreak}}':
            story.append(PageBreak()); i += 1; continue
        if s.startswith('# '):
            # Chapters flow on when there's room; {{pagebreak}} forces a new page.
            if not first_h1: story += [CondPageBreak((45 if fm.get('layout') == 'report' else 120) * mm), Spacer(1, 6)]
            first_h1 = False
            p = Paragraph(inline(s[2:]), st['h1']); p._toc = (0, s[2:]); story.append(p); i += 1; continue
        if s.startswith('## '):
            p = Paragraph(inline(s[3:]), st['h2']); p._toc = (1, s[3:])
            story.append(CondPageBreak(40 * mm)); story.append(p); i += 1; continue
        if s.startswith('### '):
            story.append(CondPageBreak(25 * mm)); story.append(Paragraph(inline(s[4:]), st['h3'])); i += 1; continue
        if s.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].strip().startswith('|'):
                cells = [c.strip() for c in lines[i].strip().strip('|').split('|')]
                if not all(re.fullmatch(r':?-+:?', c) for c in cells): rows.append(cells)
                i += 1
            story.append(table(rows)); story.append(Spacer(1, 8)); continue
        if s.startswith('> '):
            buf = []
            while i < len(lines) and lines[i].strip().startswith('>'):
                buf.append(lines[i].strip()[1:].strip()); i += 1
            story.append(note(' '.join(buf))); story.append(Spacer(1, 8)); continue
        bm = re.match(r'^(\s*)(- |\d+\. )(.*)$', line)
        if bm:
            nested = len(bm.group(1)) >= 2
            mark = '•' if bm.group(2) == '- ' else bm.group(2).strip()
            if nested and mark == '•': mark = '–'
            story.append(Paragraph(inline(bm.group(3)), st['bullet2' if nested else 'bullet'], bulletText=mark))
            i += 1
            if i < len(lines) and not lines[i].strip(): story.append(Spacer(1, 2))
            continue
        buf = [s]; i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r'^(\s*(- |\d+\. )|#|\||>|```|\{\{)', lines[i].strip()):
            buf.append(lines[i].strip()); i += 1
        story.append(Paragraph(inline(' '.join(buf)), st['body']))
    return fm, story


class Doc(BaseDocTemplate):
    def __init__(self, path, fm):
        super().__init__(str(path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=22 * mm, bottomMargin=20 * mm,
                         title=fm['title'], author='BakeWise', subject=fm.get('subtitle', ''), creator='BakeWise docs build')
        self.fm = fm
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height, id='f')
        pages = [PageTemplate('cover', [frame], onPage=self.cover), PageTemplate('body', [frame], onPage=self.chrome)]
        # A short report starts straight on a normal page, without cover or contents.
        self.addPageTemplates(pages[::-1] if fm.get('layout') == 'report' else pages)

    def cover(self, c, doc):
        w, h = A4
        c.saveState()
        c.setFillColor(BRAND); c.rect(0, h - 95 * mm, w, 95 * mm, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont('UI-Semi', 12); c.drawString(18 * mm, h - 28 * mm, 'BAKEWISE POS')
        c.setFont('UI-Bold', 30); c.drawString(18 * mm, h - 55 * mm, self.fm['title'])
        c.setFont('UI', 13); c.drawString(18 * mm, h - 66 * mm, self.fm.get('subtitle', ''))
        c.setFillColor(MUTED); c.setFont('UI', 8.5)
        c.drawString(18 * mm, 14 * mm, 'Confidential. Prepared for the client named in the agreement.')
        c.restoreState()

    def chrome(self, c, doc):
        w, h = A4
        c.saveState()
        c.setStrokeColor(LINE); c.setLineWidth(0.6)
        c.line(18 * mm, h - 14 * mm, w - 18 * mm, h - 14 * mm)
        c.setFont('UI', 8); c.setFillColor(MUTED)
        c.drawString(18 * mm, h - 11.5 * mm, f"BakeWise POS · {self.fm['title']}")
        c.drawRightString(w - 18 * mm, h - 11.5 * mm, f"{self.fm.get('doc_id', '')} · v{VERSION}")
        c.line(18 * mm, 13 * mm, w - 18 * mm, 13 * mm)
        c.drawString(18 * mm, 9 * mm, TODAY)
        c.drawRightString(w - 18 * mm, 9 * mm, f'Page {doc.page}')
        c.restoreState()

    def afterFlowable(self, f):
        if hasattr(f, '_toc'):
            level, text = f._toc
            key = f'h{id(f)}'
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(re.sub(r'[*`]', '', text), key, level=level)
            self.notify('TOCEntry', (level, inline(text), self.page, key))


def build(src):
    fm, body = parse(src.read_text(encoding='utf-8'))
    out = OUT / (src.stem + '.pdf')
    doc = Doc(out, fm)
    control = table([['Document', fm['title']], ['Reference', fm.get('doc_id', '')], ['Product version', VERSION],
                     ['Date', TODAY], ['Audience', fm.get('audience', '')], ['Status', fm.get('status', 'Issued')]],
                    [40 * mm, 134 * mm], header=False)
    if fm.get('layout') == 'report':
        head = [Paragraph(inline(fm['title']), ParagraphStyle('rt', parent=st['h1'], fontSize=22, leading=27, spaceAfter=2)),
                Paragraph(inline(fm.get('subtitle', '')), ParagraphStyle('rs', parent=st['body'], fontSize=11.5, textColor=MUTED, spaceAfter=2)),
                Paragraph(f"{TODAY} · {inline(fm.get('audience', ''))}", ParagraphStyle('rm', parent=st['body'], fontSize=8.5, textColor=MUTED, spaceAfter=10))]
        doc.multiBuild(head + body)
        return out
    toc = TableOfContents(levelStyles=[st['toc1'], st['toc2']], dotsMinLevel=0)
    story = [Spacer(1, 92 * mm), Paragraph('Document control', st['h2']), control, Spacer(1, 10),
             Paragraph('Revision history', st['h2']),
             table([['Version', 'Date', 'Change', 'By'], ['1.0', '28 October 2026', 'First issue', 'BakeWise'], ['2.0', '29 November 2026', 'Renamed BakeWise POS; updated for the new roles, the biller-to-cashier bill flow, cake advances and settlement, the live kitchen, the production module, stores and purchasing, variations and the finance workspace', 'BakeWise'], ['2.1', '1 December 2026', 'Several sites and the BakeWise cloud: linking a site, head-office sign-in per bakery, one-bakery export and restore; WhatsApp messages counted per outlet; BakeWise invoices to bakeries; the cloud on Supabase', 'BakeWise'], ['2.2', TODAY, 'New installations start blank with first-owner set-up; finance start month, zero budgets, paid-at-once suppliers and salary budget line; the bakery\u2019s own name on customer apps and finance screens; current limits stated; document references now start BW', 'BakeWise']], [22 * mm, 34 * mm, 88 * mm, 30 * mm]),
             NextPageTemplate('body'), PageBreak(), Paragraph('Contents', st['h1']), toc, PageBreak()] + body
    doc.multiBuild(story)
    return out


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    names = sys.argv[1:] or [p.stem for p in sorted(HERE.glob('*.md'))]
    for n in names:
        print('built', build(HERE / f'{n}.md'))
