"""Read the existing xlsx+SRT format without writing to the workbook."""
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as xml
from pathlib import Path
from zipfile import ZipFile


def plain(text):
    return ''.join(node.text or '' for node in text.iterfind('.//{*}t'))


def sheets(filename):
    with ZipFile(filename) as book:
        def read(part):
            return xml.fromstring(book.read(part))

        shared = [plain(row) for row in read('xl/sharedStrings.xml')] if 'xl/sharedStrings.xml' in book.namelist() else []
        links = {row.attrib['Id']: row.attrib['Target'] for row in read('xl/_rels/workbook.xml.rels')}
        result = {}
        for sheet in read('xl/workbook.xml').findall('./{*}sheets/{*}sheet'):
            link = next(value for key, value in sheet.attrib.items() if key.endswith('}id'))
            target = links[link]
            part = posixpath.normpath(target.lstrip('/') if target.startswith('/') else f'xl/{target}')
            if not part.startswith('xl/worksheets/'):
                continue
            rows = []
            for row in read(part).findall('./{*}sheetData/{*}row'):
                fields = {}
                for cell in row.findall('./{*}c'):
                    column = re.match('[A-Z]+', cell.attrib['r']).group()
                    value = cell.findtext('./{*}v', '')
                    if cell.attrib.get('t') == 's':
                        value = shared[int(value)]
                    elif cell.attrib.get('t') == 'inlineStr':
                        value = plain(cell)
                    fields[column] = value.strip()
                rows.append((int(row.attrib.get('r', len(rows) + 1)), fields))
            result[sheet.attrib['name']] = rows
        return result


def read_subtitles(filename):
    content = Path(filename).read_text(encoding='utf-8-sig').strip()
    cues = {}
    for cue in re.split(r'\n\s*\n', content):
        rows = cue.splitlines()
        match = re.fullmatch(r'(\d{2}:\d{2}:\d{2},\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2},\d{3})', rows[1]) if len(rows) >= 3 else None
        if not match or not rows[0].isdecimal() or int(rows[0]) in cues or match[1] >= match[2] or not any(rows[2:]):
            raise ValueError('SRT 字幕序号或时间码无效')
        cues[int(rows[0])] = match.groups()
    return cues


def audit(workbook, subtitles, catalog):
    tables = sheets(workbook)
    missing = {'轴步骤', '时间轴对照'} - tables.keys()
    if missing:
        raise ValueError(f'缺少工作表 {"、".join(sorted(missing))}')
    cues = read_subtitles(subtitles)
    local = json.loads(Path(catalog).read_text(encoding='utf-8-sig'))['storage']['local']
    operators = local['def.operator-editor.library.v1']
    aliases = {row['name']: row['name'] for row in operators.values()}
    aliases.update({key: row['name'] for key, row in operators.items()})
    if '智识·诀' in aliases and '意志·诀' in aliases:
        aliases.update({'诀': '诀', '智识·诀': '诀', '意志·诀': '诀'})
    prefixes = sorted(aliases, key=len, reverse=True)
    issues = []
    warnings = []
    rows = tables['轴步骤']
    heading = next((i for i, (_, row) in enumerate(rows) if '技能' in row.values()), None)
    if heading is None:
        raise ValueError('轴步骤缺少「技能」列表头')
    columns = {name: column for column, name in rows[heading][1].items()}
    team = None
    for number, row in rows[:heading]:
        cells = list(row.values())
        for index, value in enumerate(cells):
            match = re.match(r'^(?:队伍|队员|阵容)\s*[:：]?\s*(.*)$', value)
            if not match:
                continue
            typed = re.split(r'[、,，/／\s]+', ' '.join([match[1], *cells[index + 1:]]).strip())
            team = [aliases.get(name, name) for name in typed if name]
            issues.extend(f'第 {number} 行队员「{name}」不是工作台干员' for name in typed if name and name not in aliases)
            break
    steps = []
    for number, row in rows[heading + 1:]:
        if not any(row.values()):
            continue
        skill = row.get(columns['技能'], '')
        explicit = row.get(columns.get('干员') or columns.get('出手干员'), '')
        name = explicit or next((name for name in prefixes if skill.startswith(name)), '')
        if not skill or not name or name not in aliases or skill == name:
            issues.append(f'轴步骤第 {number} 行缺少可识别的干员或技能')
            continue
        actor = aliases[name]
        if team is not None and actor not in team:
            issues.append(f'轴步骤第 {number} 行的干员「{actor}」未列在队伍')
        cue_ref = row.get(columns.get('对应字幕序号'), '')
        for cue in re.findall(r'\d+', cue_ref):
            if int(cue) not in cues:
                issues.append(f'轴步骤第 {number} 行的字幕 {cue} 在 SRT 中不存在')
        steps.append({'row': number, 'actor': actor, 'skill': skill})
    if not steps:
        issues.append('没有可读取的出手步骤')
    roster = team if team is not None else list(dict.fromkeys(step['actor'] for step in steps))
    if len(roster) != 4 or len(set(roster)) != 4:
        issues.append(f'队伍需要四名不同干员，当前 {len(set(roster))} 名：{"、".join(roster)}')

    timing = tables['时间轴对照']
    headings = next((row for _, row in timing if '字幕序号' in row.values()), {})
    header = {name: col for col, name in headings.items()}
    if not {'字幕序号', '时间码（起）', '时间码（止）'} <= header.keys():
        issues.append('时间轴对照缺少字幕序号、起止时间列')
    else:
        for number, row in timing:
            cue = row.get(header['字幕序号'], '')
            if cue.isdecimal() and cues.get(int(cue)) != (row.get(header['时间码（起）']), row.get(header['时间码（止）'])):
                issues.append(f'时间轴对照第 {number} 行的字幕 {cue} 与 SRT 时间不一致')

    # Free-form guides may omit loadouts. Require recognizable gear names, not just words such as “专武”.
    gear_sets = local['def.equipment-sheet.library.v1']['gearSets'].values()
    weapons = [row['name'] for row in local['def.weapon-sheet.library.v1'].values()]
    sets = [row['name'] for row in gear_sets]
    texts = [' '.join(row.values()) for table in tables.values() for _, row in table]
    texts += Path(subtitles).read_text(encoding='utf-8-sig').splitlines()
    loadouts = {}
    for actor in roster:
        names = [name for name, resolved in aliases.items() if resolved == actor]
        candidates = [text for text in texts if any(name in text for name in names)]
        weapon = next((name for name in sorted(weapons, key=len, reverse=True) if any(name in text for text in candidates)), None)
        gear = next((name for name in sorted(sets, key=len, reverse=True) if any(name in text for text in candidates)), None)
        loadouts[actor] = {'weapon': weapon, 'set': gear}
        if not weapon or not gear:
            warnings.append(f'缺配装：{actor} 缺少{"武器和套装" if not weapon and not gear else "武器" if not weapon else "套装"}。')
    return {'team': roster, 'steps': steps, 'subtitleCues': len(cues), 'loadouts': loadouts, 'issues': issues, 'warnings': warnings}


try:
    report = audit(*sys.argv[1:])
except (ValueError, KeyError, OSError, xml.ParseError) as error:
    report = {'issues': [str(error)], 'warnings': []}
print(json.dumps(report, ensure_ascii=False, indent=2))
sys.exit(1 if report['issues'] else 0)
