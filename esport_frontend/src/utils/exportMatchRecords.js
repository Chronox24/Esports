import ExcelJS from 'exceljs';
import { buildMapBucketKey, calculateAverageMapKda, computeMatchRatios } from './crossTournamentAnalysis';
import { getAgentRoleStyle } from './agentHelper';

const THEME = {
  navy: 'FF0F172A',
  slateDark: 'FF1E293B',
  slateHeader: 'FF334155',
  cyanAccent: 'FF06B6D4',
  cyanText: 'FF38BDF8',
  cyanLink: 'FF0E7490',
  white: 'FFFFFFFF',
  zebraLight: 'FFF8FAFC',
  summaryFill: 'FFE2E8F0',
  borderLight: 'FFCBD5E1',
  borderGroup: 'FF94A3B8',
  borderDark: 'FF475569',
  textPrimary: 'FF0F172A',
  textSecondary: 'FF334155',
  textMuted: 'FF64748B',
  textOnDark: 'FFF8FAFC',
  subtitleOnDark: 'FFCBD5E1',
  winFill: 'FFDCFCE7',
  winText: 'FF166534',
  lossFill: 'FFFEE2E2',
  lossText: 'FF991B1B',
  eliteFill: 'FFECFDF5',
  eliteText: 'FF047857',
  purpleText: 'FF6D28D9',
  purpleSoft: 'FFF5F3FF',
  amberFill: 'FFFEF3C7',
  amberText: 'FFB45309',
  roseText: 'FFB91C1C',
};

const ROLE_STYLES = {
  Duelist: { textArgb: 'FFBE123C', fillArgb: 'FFFFF1F2' },
  Initiator: { textArgb: 'FFB45309', fillArgb: 'FFFFFBEB' },
  Controller: { textArgb: 'FF6D28D9', fillArgb: 'FFF5F3FF' },
  Sentinel: { textArgb: 'FF047857', fillArgb: 'FFECFDF5' },
};

const THIN_BORDER = { style: 'thin', color: { argb: THEME.borderLight } };

function createWorkbook() {
  const WorkbookCtor = ExcelJS?.Workbook || ExcelJS?.default?.Workbook || globalThis.ExcelJS?.Workbook;
  if (!WorkbookCtor) {
    throw new Error('ExcelJS Workbook constructor unavailable');
  }
  return new WorkbookCtor();
}

function isRowWin(row) {
  const w = String(row?.win ?? '').toLowerCase();
  return row?.win === true || w === 'true' || w === '1' || w === 'win';
}

function getColLetter(colNumber) {
  let num = colNumber;
  let letter = '';
  while (num > 0) {
    const mod = (num - 1) % 26;
    letter = String.fromCharCode(65 + mod) + letter;
    num = Math.floor((num - mod) / 26);
  }
  return letter;
}

function buildBannerAndHeaders(sheet, { title, subtitle, columns, filterEndRow }) {
  const lastColLetter = getColLetter(columns.length);

  sheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = title;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: THEME.cyanText } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.navy } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 30;

  sheet.mergeCells(`A2:${lastColLetter}2`);
  const subCell = sheet.getCell('A2');
  subCell.value = subtitle;
  subCell.font = { name: 'Calibri', size: 9.5, bold: false, color: { argb: THEME.subtitleOnDark } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.slateDark } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 20;

  sheet.getRow(3).height = 8;

  const headerRow = sheet.getRow(4);
  headerRow.height = 28;
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textOnDark } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.navy } };
    cell.alignment = { vertical: 'middle', horizontal: col.headerAlign || col.align || 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: THEME.slateHeader } },
      left: { style: 'thin', color: { argb: THEME.slateHeader } },
      right: { style: 'thin', color: { argb: THEME.slateHeader } },
      bottom: { style: 'medium', color: { argb: THEME.cyanAccent } },
    };
  });

  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: filterEndRow || 4, column: columns.length },
  };
  sheet.views = [{ state: 'frozen', ySplit: 4, xSplit: 0, showGridLines: true }];
}

function finalizeSheetLayout(sheet, columns, startRow, endRow) {
  columns.forEach((col, colIdx) => {
    let maxLen = col.header.length + 3;
    for (let r = startRow; r <= endRow; r += 1) {
      const val = sheet.getRow(r).getCell(colIdx + 1).value;
      const resolved = val && typeof val === 'object' && 'result' in val ? val.result : val;
      if (resolved === null || resolved === undefined) continue;
      let len = 0;
      if (resolved instanceof Date) {
        len = 16;
      } else if (typeof resolved === 'number' && col.numFmt && col.numFmt.includes('.00')) {
        len = `${resolved.toFixed(2)}`.length;
      } else if (typeof resolved === 'number' && col.numFmt && col.numFmt.includes('%')) {
        len = `${(resolved * 100).toFixed(1)}%`.length;
      } else {
        len = String(resolved).length;
      }
      if (len > maxLen) maxLen = len;
    }
    const minW = col.minWidth ?? 10;
    const maxW = col.maxWidth ?? 40;
    sheet.getColumn(colIdx + 1).width = Math.min(Math.max(maxLen + 4, minW), maxW);
  });

  sheet.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
}

function resolveCombatColor(value, { eliteThreshold, goodThreshold, badThreshold, goodArgb = THEME.cyanLink }) {
  if (value >= eliteThreshold) return { textArgb: THEME.eliteText, fillArgb: THEME.eliteFill };
  if (value >= goodThreshold) return { textArgb: goodArgb, fillArgb: null };
  if (badThreshold !== undefined && value < badThreshold) return { textArgb: THEME.roseText, fillArgb: null };
  return { textArgb: THEME.textSecondary, fillArgb: null };
}

function writeMatchRecordsSheet(workbook, records, meta) {
  const sheet = workbook.addWorksheet('Match Records', {
    properties: { tabColor: { argb: THEME.cyanAccent } },
  });

  const hasCrossfire = records.some((r) => String(r.game || '').toLowerCase() === 'crossfire');
  const hasValorant = records.some((r) => String(r.game || '').toLowerCase() === 'valorant');
  const hasAnyHeadshots = records.some((r) => Number(r.headshots) > 0);
  const showValorantCols = hasValorant || !hasCrossfire;
  const showHeadshotCol = hasCrossfire || hasAnyHeadshots;

  const columns = [
    { key: 'tournament', header: 'Tournament', align: 'left', minWidth: 18, maxWidth: 40 },
    { key: 'game', header: 'Game', align: 'center', minWidth: 12, maxWidth: 15 },
    { key: 'week', header: 'Wk', align: 'center', minWidth: 8, maxWidth: 10, numFmt: '0' },
    { key: 'day', header: 'Day', align: 'center', minWidth: 8, maxWidth: 10, numFmt: '0' },
    { key: 'match', header: 'Match', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0' },
    { key: 'set', header: 'Set', align: 'center', minWidth: 10, maxWidth: 11, numFmt: '0' },
    { key: 'map', header: 'Map', align: 'left', minWidth: 12, maxWidth: 18 },
    { key: 'team', header: 'Team', align: 'left', minWidth: 16, maxWidth: 28 },
    { key: 'ign', header: 'Player IGN', align: 'left', minWidth: 15, maxWidth: 24 },
    ...(showValorantCols ? [{ key: 'agent', header: 'Agent', align: 'center', minWidth: 12, maxWidth: 16 }] : []),
    { key: 'result', header: 'Result', align: 'center', minWidth: 11, maxWidth: 12 },
    { key: 'kills', header: 'Kills', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0', sum: true },
    { key: 'deaths', header: 'Deaths', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0', sum: true },
    { key: 'assists', header: 'Assists', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0', sum: true },
    { key: 'diff', header: '+/-', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '+#,##0;-#,##0;0', sum: true },
    { key: 'kd', header: 'K/D Ratio', align: 'center', minWidth: 13, maxWidth: 15, numFmt: '0.00', avg: true },
    { key: 'kda', header: 'K/DA Ratio', align: 'center', minWidth: 14, maxWidth: 16, numFmt: '0.00', avg: true },
    ...(showHeadshotCol ? [{ key: 'headshots', header: 'Headshots', align: 'center', minWidth: 13, maxWidth: 15, numFmt: '#,##0', sum: true }] : []),
    ...(showValorantCols
      ? [
          { key: 'plants', header: 'Plants', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0', sum: true },
          { key: 'defuses', header: 'Defuses', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '#,##0', sum: true },
          { key: 'aces', header: 'Aces', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0', sum: true },
        ]
      : []),
    { key: 'rounds', header: 'Rounds', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'date', header: 'Recorded At', align: 'center', minWidth: 20, maxWidth: 22, numFmt: 'yyyy-mm-dd hh:mm' },
  ];

  const dataStartRow = 5;
  const dataEndRow = dataStartRow + records.length - 1;

  buildBannerAndHeaders(sheet, {
    title: `RAW MATCH PERFORMANCE RECORDS  —  ${meta.scopeTitle.toUpperCase()}`,
    subtitle: `Exported: ${meta.exportedAtDisplay}   |   Scope: ${meta.gameScope}   |   Records: ${records.length}   |   Maps/Sets: ${meta.uniqueMapsCount}   |   Teams: ${meta.teamsCount}   |   Players: ${meta.playersCount}`,
    columns,
    filterEndRow: dataEndRow,
  });

  let groupParity = 0;
  let prevGroupKey = null;

  records.forEach((r, idx) => {
    const rowNumber = dataStartRow + idx;
    const groupKey = buildMapBucketKey(r);
    if (prevGroupKey !== null && groupKey !== prevGroupKey) {
      groupParity = 1 - groupParity;
    }
    const nextGroupKey = idx + 1 < records.length ? buildMapBucketKey(records[idx + 1]) : null;
    const isEndOfMapGroup = nextGroupKey !== null && nextGroupKey !== groupKey;
    prevGroupKey = groupKey;

    const { kills, deaths, assists, kd, kda } = computeMatchRatios(r);
    const diff = kills - deaths;
    const won = isRowWin(r);
    const plants = Number(r.plants ?? r.plant ?? 0) || 0;
    const defuses = Number(r.defuse ?? r.defuses ?? 0) || 0;
    const aces = Number(r.aces ?? r.ace ?? 0) || 0;
    const headshots = Number(r.headshots ?? 0) || 0;
    const rounds = Number(r.rounds ?? 0) || 0;
    const createdAt = r.created_at ? new Date(r.created_at) : null;
    const agentRoleStyle = r.agent ? ROLE_STYLES[getAgentRoleStyle(r.agent).role] : null;

    const rowValues = columns.map((col) => {
      switch (col.key) {
        case 'tournament': return r.tournament_name || meta.fallbackTournament || 'Regular';
        case 'game': return String(r.game || 'VALORANT').toUpperCase();
        case 'week': return r.week !== undefined && r.week !== null && r.week !== '' ? Number(r.week) : null;
        case 'day': return r.day !== undefined && r.day !== null && r.day !== '' ? Number(r.day) : null;
        case 'match': return r.match !== undefined && r.match !== null && r.match !== '' ? Number(r.match) : null;
        case 'set': return r.set_num !== undefined && r.set_num !== null && r.set_num !== '' ? Number(r.set_num) : null;
        case 'map': return r.map || '-';
        case 'team': return r.team_name || '-';
        case 'ign': return r.ign || '-';
        case 'agent': return r.agent || r.group_label || '-';
        case 'result': return won ? 'WIN' : 'LOSS';
        case 'kills': return kills;
        case 'deaths': return deaths;
        case 'assists': return assists;
        case 'diff': return diff;
        case 'kd': return Number(kd.toFixed(4));
        case 'kda': return Number(kda.toFixed(4));
        case 'headshots': return headshots;
        case 'plants': return plants;
        case 'defuses': return defuses;
        case 'aces': return aces;
        case 'rounds': return rounds;
        case 'date': return createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : '';
        default: return '';
      }
    });

    const row = sheet.getRow(rowNumber);
    row.values = rowValues;
    row.height = 21;

    const baseFill = groupParity === 0 ? THEME.white : THEME.zebraLight;
    const bottomBorder = isEndOfMapGroup
      ? { style: 'medium', color: { argb: THEME.borderGroup } }
      : THIN_BORDER;

    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.font = { name: 'Calibri', size: 10, color: { argb: THEME.textPrimary } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'center' };
      cell.border = { top: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER, bottom: bottomBorder };
      if (col.numFmt && cell.value !== null && cell.value !== '') {
        cell.numFmt = col.numFmt;
      }

      if (col.key === 'tournament' || col.key === 'date') {
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: THEME.textSecondary } };
      } else if (col.key === 'game') {
        cell.font = {
          name: 'Calibri',
          size: 9.5,
          bold: true,
          color: { argb: cell.value === 'VALORANT' ? THEME.cyanLink : 'FF1D4ED8' },
        };
      } else if (col.key === 'set') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.cyanLink } };
      } else if (col.key === 'team' || col.key === 'ign' || col.key === 'map') {
        cell.font = { name: 'Calibri', size: 10, bold: col.key !== 'map', color: { argb: THEME.textPrimary } };
      } else if (col.key === 'agent' && agentRoleStyle) {
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: agentRoleStyle.textArgb } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: agentRoleStyle.fillArgb } };
      } else if (col.key === 'result') {
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: won ? THEME.winText : THEME.lossText } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: won ? THEME.winFill : THEME.lossFill } };
      } else if (col.key === 'kills') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textPrimary } };
      } else if (col.key === 'diff') {
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: diff > 0 ? THEME.winText : diff < 0 ? THEME.lossText : THEME.textMuted },
        };
      } else if (col.key === 'kd') {
        const style = resolveCombatColor(kd, { eliteThreshold: 1.5, goodThreshold: 1.0, badThreshold: 0.8 });
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: style.textArgb } };
        if (style.fillArgb) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.fillArgb } };
      } else if (col.key === 'kda') {
        const style = resolveCombatColor(kda, {
          eliteThreshold: 2.0,
          goodThreshold: 1.2,
          badThreshold: 0.9,
          goodArgb: THEME.purpleText,
        });
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: style.textArgb } };
        if (style.fillArgb) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.fillArgb } };
      } else if (col.key === 'aces' && aces > 0) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.amberText } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.amberFill } };
      } else if ((col.key === 'plants' && plants > 0) || (col.key === 'defuses' && defuses > 0)) {
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: col.key === 'plants' ? THEME.eliteText : THEME.cyanLink },
        };
      }
    });
  });

  // Blank gap prevents Excel AutoFilter sort from pulling the Total row into player rows
  sheet.getRow(dataEndRow + 1).height = 8;
  const totalRowNum = dataEndRow + 2;
  const totalRow = sheet.getRow(totalRowNum);
  totalRow.height = 24;

  const avgKdVal = records.length > 0 ? records.reduce((s, r) => s + computeMatchRatios(r).kd, 0) / records.length : 0;
  const avgKdaVal = records.length > 0 ? records.reduce((s, r) => s + computeMatchRatios(r).kda, 0) / records.length : 0;

  columns.forEach((col, cIdx) => {
    const colIdx = cIdx + 1;
    const colLetter = getColLetter(colIdx);
    const cell = totalRow.getCell(colIdx);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.summaryFill } };
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textPrimary } };
    cell.alignment = { vertical: 'middle', horizontal: col.align || 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: THEME.borderDark } },
      bottom: { style: 'double', color: { argb: THEME.navy } },
      left: THIN_BORDER,
      right: THIN_BORDER,
    };

    if (cIdx === 0) {
      cell.value = `TOTAL / AVG (${records.length} Rows)`;
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    } else if (col.sum) {
      const totalVal = records.reduce((acc, r) => {
        if (col.key === 'diff') return acc + ((Number(r.kills) || 0) - (Number(r.deaths) || 0));
        if (col.key === 'defuses') return acc + (Number(r.defuse ?? r.defuses ?? 0) || 0);
        if (col.key === 'plants') return acc + (Number(r.plants ?? r.plant ?? 0) || 0);
        if (col.key === 'aces') return acc + (Number(r.aces ?? r.ace ?? 0) || 0);
        return acc + (Number(r[col.key]) || 0);
      }, 0);
      cell.value = { formula: `SUBTOTAL(109,${colLetter}${dataStartRow}:${colLetter}${dataEndRow})`, result: totalVal };
      cell.numFmt = col.numFmt;
    } else if (col.avg) {
      const avgResult = col.key === 'kda' ? Number(avgKdaVal.toFixed(4)) : Number(avgKdVal.toFixed(4));
      cell.value = { formula: `SUBTOTAL(101,${colLetter}${dataStartRow}:${colLetter}${dataEndRow})`, result: avgResult };
      cell.numFmt = col.numFmt;
    } else if (col.key === 'result') {
      const winRows = records.filter(isRowWin).length;
      cell.value = `${winRows}W / ${records.length - winRows}L`;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: THEME.textSecondary } };
    }
  });

  finalizeSheetLayout(sheet, columns, 4, totalRowNum);
}

function buildPlayerAggregates(records) {
  const byPlayer = new Map();

  records.forEach((r) => {
    const ign = String(r.ign || '').trim();
    if (!ign) return;
    const key = ign.toLowerCase();
    if (!byPlayer.has(key)) {
      byPlayer.set(key, {
        ign,
        team: r.team_name || '-',
        rows: [],
        mapSet: new Map(),
      });
    }
    const entry = byPlayer.get(key);
    if (r.team_name) entry.team = r.team_name;
    entry.rows.push(r);

    const mKey = buildMapBucketKey(r);
    if (!entry.mapSet.has(mKey)) {
      entry.mapSet.set(mKey, { win: false });
    }
    if (isRowWin(r)) {
      entry.mapSet.get(mKey).win = true;
    }
  });

  const list = Array.from(byPlayer.values()).map((entry) => {
    let kills = 0;
    let deaths = 0;
    let assists = 0;
    let rounds = 0;
    let headshots = 0;
    let plants = 0;
    let defuses = 0;
    let aces = 0;

    entry.rows.forEach((r) => {
      kills += Number(r.kills) || 0;
      deaths += Number(r.deaths) || 0;
      assists += Number(r.assists) || 0;
      rounds += Number(r.rounds) || 0;
      headshots += Number(r.headshots) || 0;
      plants += Number(r.plants ?? r.plant ?? 0) || 0;
      defuses += Number(r.defuse ?? r.defuses ?? 0) || 0;
      aces += Number(r.aces ?? r.ace ?? 0) || 0;
    });

    const maps = entry.mapSet.size || entry.rows.length;
    let wins = 0;
    entry.mapSet.forEach((m) => {
      if (m.win) wins += 1;
    });
    const losses = Math.max(0, maps - wins);
    const winRate = maps > 0 ? wins / maps : 0;
    const kd = deaths > 0 ? kills / deaths : kills > 0 ? kills : 0;
    const avgKda = calculateAverageMapKda(entry.rows);
    const kr = rounds > 0 ? kills / rounds : 0;
    const sr = rounds > 0 ? Math.max(0, 1 - deaths / rounds) : 0;
    const hk = kills > 0 ? headshots / kills : 0;

    return {
      ign: entry.ign,
      team: entry.team,
      maps,
      wins,
      losses,
      winRate,
      kills,
      deaths,
      assists,
      diff: kills - deaths,
      kd,
      avgKda,
      kr,
      sr,
      hk,
      headshots,
      plants,
      defuses,
      aces,
      rounds,
      rows: entry.rows,
    };
  });

  return list
    .sort((a, b) => b.avgKda - a.avgKda || b.kd - a.kd || b.kills - a.kills)
    .map((item, idx) => ({ rank: idx + 1, ...item }));
}

function writePlayerSummarySheet(workbook, records, meta, playerAggregates) {
  const sheet = workbook.addWorksheet('Player Summary', {
    properties: { tabColor: { argb: THEME.purpleText } },
  });

  const hasCrossfire = records.some((r) => String(r.game || '').toLowerCase() === 'crossfire');
  const hasValorant = records.some((r) => String(r.game || '').toLowerCase() === 'valorant');
  const hasAnyHeadshots = records.some((r) => Number(r.headshots) > 0);
  const showValorantCols = hasValorant || !hasCrossfire;
  const showHeadshotCols = hasCrossfire || hasAnyHeadshots;

  const columns = [
    { key: 'rank', header: 'Rank', align: 'center', minWidth: 10, maxWidth: 11, numFmt: '0' },
    { key: 'ign', header: 'Player IGN', align: 'left', minWidth: 15, maxWidth: 24 },
    { key: 'team', header: 'Team', align: 'left', minWidth: 16, maxWidth: 28 },
    { key: 'maps', header: 'Maps', align: 'center', minWidth: 10, maxWidth: 11, numFmt: '0' },
    { key: 'wins', header: 'W', align: 'center', minWidth: 8, maxWidth: 10, numFmt: '0' },
    { key: 'losses', header: 'L', align: 'center', minWidth: 8, maxWidth: 10, numFmt: '0' },
    { key: 'winRate', header: 'Win %', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '0.0%' },
    { key: 'kills', header: 'Kills', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'deaths', header: 'Deaths', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'assists', header: 'Assists', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'diff', header: '+/-', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '+#,##0;-#,##0;0' },
    { key: 'kd', header: 'K/D', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0.00' },
    { key: 'avgKda', header: 'Avg K/DA', align: 'center', minWidth: 13, maxWidth: 15, numFmt: '0.00' },
    { key: 'kr', header: 'K/R', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0.00' },
    { key: 'sr', header: 'S/R', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0.00' },
    ...(showHeadshotCols ? [{ key: 'hk', header: 'H/K', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0.00' }] : []),
    ...(showValorantCols
      ? [
          { key: 'plants', header: 'Plants', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
          { key: 'defuses', header: 'Defuses', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '#,##0' },
          { key: 'aces', header: 'Aces', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
        ]
      : []),
    { key: 'rounds', header: 'Rounds', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
  ];

  const dataStartRow = 5;
  const lastDataRow = dataStartRow + playerAggregates.length - 1;

  buildBannerAndHeaders(sheet, {
    title: `PLAYER PERFORMANCE RANKINGS  —  ${meta.scopeTitle.toUpperCase()}`,
    subtitle: `Ranked by Avg K/DA (Arithmetic mean of per-map K/DA)   |   Players: ${playerAggregates.length}   |   MVP: ${playerAggregates[0]?.ign || '-'} (${playerAggregates[0] ? playerAggregates[0].avgKda.toFixed(2) : '0.00'})`,
    columns,
    filterEndRow: lastDataRow,
  });

  playerAggregates.forEach((p, idx) => {
    const rowNum = dataStartRow + idx;
    const isMvp = p.rank === 1;
    const baseFill = isMvp ? THEME.amberFill : idx % 2 === 0 ? THEME.white : THEME.zebraLight;

    const row = sheet.getRow(rowNum);
    row.height = 22;
    row.values = columns.map((c) => p[c.key]);

    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.font = { name: 'Calibri', size: 10, color: { argb: THEME.textPrimary } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'center' };
      cell.border = { top: THIN_BORDER, bottom: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER };
      if (col.numFmt) cell.numFmt = col.numFmt;

      if (col.key === 'rank') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: isMvp ? THEME.amberText : THEME.textSecondary } };
      } else if (col.key === 'ign' || col.key === 'team') {
        cell.font = { name: 'Calibri', size: 10, bold: col.key === 'ign' || isMvp, color: { argb: THEME.textPrimary } };
      } else if (col.key === 'diff') {
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: p.diff > 0 ? THEME.winText : p.diff < 0 ? THEME.lossText : THEME.textMuted },
        };
      } else if (col.key === 'kd') {
        const s = resolveCombatColor(p.kd, { eliteThreshold: 1.5, goodThreshold: 1.0, badThreshold: 0.8 });
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: s.textArgb } };
      } else if (col.key === 'avgKda') {
        cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: isMvp ? THEME.amberText : THEME.purpleText } };
        if (!isMvp) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.purpleSoft } };
      }
    });
  });

  const noteRowNum = lastDataRow + 2;
  const lastColLetter = getColLetter(columns.length);
  sheet.mergeCells(`A${noteRowNum}:${lastColLetter}${noteRowNum}`);
  const noteCell = sheet.getCell(`A${noteRowNum}`);
  noteCell.value = 'Formulas:   Avg K/DA = Mean of (Kills + Assists) / Deaths across maps played   |   K/D = Total Kills / Total Deaths   |   K/R = Kills / Rounds   |   S/R = 1 - (Deaths / Rounds)   |   +/- = Kills - Deaths';
  noteCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: THEME.textMuted } };
  sheet.getRow(noteRowNum).height = 18;

  finalizeSheetLayout(sheet, columns, 4, lastDataRow);
}

function writeMapMatrixSheet(workbook, records, meta, playerAggregates) {
  const orderedMaps = new Map();
  const distinctMatches = new Set(
    records.map((r) => `${r.tournament_name || ''}|${r.week ?? ''}|${r.day ?? ''}|${r.match ?? ''}`).filter(Boolean)
  );
  const showMatchPrefix = distinctMatches.size > 1;

  const sortedRows = [...records].sort((a, b) => {
    const tCmp = String(a.tournament_name || '').localeCompare(String(b.tournament_name || ''));
    if (tCmp !== 0) return tCmp;
    const wDiff = (Number(a.week) || 0) - (Number(b.week) || 0);
    if (wDiff !== 0) return wDiff;
    const dDiff = (Number(a.day) || 0) - (Number(b.day) || 0);
    if (dDiff !== 0) return dDiff;
    const mDiff = (Number(a.match) || 0) - (Number(b.match) || 0);
    if (mDiff !== 0) return mDiff;
    const sDiff = (Number(a.set_num) || 0) - (Number(b.set_num) || 0);
    if (sDiff !== 0) return sDiff;
    return String(a.map || '').localeCompare(String(b.map || ''));
  });

  sortedRows.forEach((r) => {
    const key = buildMapBucketKey(r);
    if (!orderedMaps.has(key)) {
      const matchPrefix = showMatchPrefix && r.match ? `M${r.match} ` : '';
      const setLabel = r.set_num ? `${matchPrefix}Map ${r.set_num}` : `${matchPrefix}Map ${orderedMaps.size + 1}`;
      const mapName = r.map ? ` (${r.map})` : '';
      orderedMaps.set(key, `${setLabel}${mapName}`);
    }
  });

  const mapEntries = Array.from(orderedMaps.entries());
  if (mapEntries.length === 0 || mapEntries.length > 15) return;

  const sheet = workbook.addWorksheet('Map KDA Matrix', {
    properties: { tabColor: { argb: THEME.eliteText } },
  });

  const columns = [
    { key: 'rank', header: 'Rank', align: 'center', minWidth: 10, maxWidth: 11, numFmt: '0' },
    { key: 'ign', header: 'Player IGN', align: 'left', minWidth: 15, maxWidth: 24 },
    { key: 'team', header: 'Team', align: 'left', minWidth: 16, maxWidth: 28 },
    ...mapEntries.map(([mKey, label], i) => ({
      key: `map_${i}`,
      mapKey: mKey,
      header: label,
      align: 'center',
      minWidth: 14,
      maxWidth: 22,
      numFmt: '0.00',
    })),
    { key: 'avgKda', header: 'K/DA Ratio', align: 'center', minWidth: 14, maxWidth: 16, numFmt: '0.00' },
  ];

  const dataStartRow = 5;
  const lastDataRow = dataStartRow + playerAggregates.length - 1;

  buildBannerAndHeaders(sheet, {
    title: `PER-MAP K/DA BREAKDOWN  —  ${meta.scopeTitle.toUpperCase()}`,
    subtitle: `Formula: (Map 1 + Map 2 + ... + Map N) / Maps Played   |   Maps Included: ${mapEntries.length}   |   Sorted by Official Avg K/DA`,
    columns,
    filterEndRow: lastDataRow,
  });

  const firstMapColLetter = getColLetter(4);
  const lastMapColLetter = getColLetter(3 + mapEntries.length);

  playerAggregates.forEach((p, idx) => {
    const rowNum = dataStartRow + idx;
    const isMvp = p.rank === 1;
    const baseFill = isMvp ? THEME.amberFill : idx % 2 === 0 ? THEME.white : THEME.zebraLight;

    const perMapBuckets = new Map();
    p.rows.forEach((r) => {
      const mKey = buildMapBucketKey(r);
      if (!perMapBuckets.has(mKey)) perMapBuckets.set(mKey, { kills: 0, deaths: 0, assists: 0 });
      const b = perMapBuckets.get(mKey);
      b.kills += Number(r.kills) || 0;
      b.deaths += Number(r.deaths) || 0;
      b.assists += Number(r.assists) || 0;
    });

    const row = sheet.getRow(rowNum);
    row.height = 22;
    row.values = columns.map((col) => {
      if (col.key === 'rank') return p.rank;
      if (col.key === 'ign') return p.ign;
      if (col.key === 'team') return p.team;
      if (col.key === 'avgKda') {
        return {
          formula: `IFERROR(AVERAGE(${firstMapColLetter}${rowNum}:${lastMapColLetter}${rowNum}), 0)`,
          result: Number(p.avgKda.toFixed(4)),
        };
      }
      const bucket = perMapBuckets.get(col.mapKey);
      if (!bucket) return null;
      const mapKda = bucket.deaths > 0 ? (bucket.kills + bucket.assists) / bucket.deaths : bucket.kills + bucket.assists;
      return Number(mapKda.toFixed(4));
    });

    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.font = { name: 'Calibri', size: 10, color: { argb: THEME.textPrimary } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'center' };
      cell.border = { top: THIN_BORDER, bottom: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER };
      if (col.numFmt && cell.value !== null) cell.numFmt = col.numFmt;

      if (col.key === 'ign') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textPrimary } };
      } else if (col.key === 'avgKda') {
        cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: isMvp ? THEME.amberText : THEME.eliteText } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isMvp ? THEME.amberFill : THEME.eliteFill } };
      } else if (col.key.startsWith('map_') && typeof cell.value === 'number' && cell.value >= 2.0) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.eliteText } };
      }
    });
  });

  finalizeSheetLayout(sheet, columns, 4, lastDataRow);
}

function writeTeamSummarySheet(workbook, records, meta, playerAggregates) {
  const teams = new Map();

  records.forEach((r) => {
    const teamName = String(r.team_name || '').trim();
    if (!teamName) return;
    const key = teamName.toLowerCase();
    if (!teams.has(key)) {
      teams.set(key, {
        team: teamName,
        players: new Set(),
        mapOutcomes: new Map(),
        kills: 0,
        deaths: 0,
        assists: 0,
        plants: 0,
        defuses: 0,
        aces: 0,
      });
    }
    const t = teams.get(key);
    if (r.ign) t.players.add(String(r.ign).trim().toLowerCase());
    t.kills += Number(r.kills) || 0;
    t.deaths += Number(r.deaths) || 0;
    t.assists += Number(r.assists) || 0;
    t.plants += Number(r.plants ?? r.plant ?? 0) || 0;
    t.defuses += Number(r.defuse ?? r.defuses ?? 0) || 0;
    t.aces += Number(r.aces ?? r.ace ?? 0) || 0;

    const mKey = buildMapBucketKey(r);
    if (!t.mapOutcomes.has(mKey)) t.mapOutcomes.set(mKey, false);
    if (isRowWin(r)) t.mapOutcomes.set(mKey, true);
  });

  if (teams.size === 0) return;

  const hasCrossfire = records.some((r) => String(r.game || '').toLowerCase() === 'crossfire');
  const hasValorant = records.some((r) => String(r.game || '').toLowerCase() === 'valorant');
  const showValorantCols = hasValorant || !hasCrossfire;

  const teamRows = Array.from(teams.values())
    .map((t) => {
      const maps = t.mapOutcomes.size;
      let wins = 0;
      t.mapOutcomes.forEach((won) => {
        if (won) wins += 1;
      });
      const losses = Math.max(0, maps - wins);
      const winRate = maps > 0 ? wins / maps : 0;
      const kd = t.deaths > 0 ? t.kills / t.deaths : t.kills;
      const teamPlayers = playerAggregates.filter((p) => p.team.toLowerCase() === t.team.toLowerCase());
      const avgPlayerKda = teamPlayers.length > 0
        ? teamPlayers.reduce((sum, p) => sum + p.avgKda, 0) / teamPlayers.length
        : 0;

      return {
        team: t.team,
        players: t.players.size,
        maps,
        wins,
        losses,
        winRate,
        kills: t.kills,
        deaths: t.deaths,
        assists: t.assists,
        diff: t.kills - t.deaths,
        kd,
        avgPlayerKda,
        plants: t.plants,
        defuses: t.defuses,
        aces: t.aces,
      };
    })
    .sort((a, b) => b.winRate - a.winRate || b.avgPlayerKda - a.avgPlayerKda || b.kd - a.kd)
    .map((t, idx) => ({ rank: idx + 1, ...t }));

  const sheet = workbook.addWorksheet('Team Summary', {
    properties: { tabColor: { argb: THEME.amberText } },
  });

  const columns = [
    { key: 'rank', header: 'Rank', align: 'center', minWidth: 10, maxWidth: 11, numFmt: '0' },
    { key: 'team', header: 'Team', align: 'left', minWidth: 16, maxWidth: 28 },
    { key: 'players', header: 'Players', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '0' },
    { key: 'maps', header: 'Maps Played', align: 'center', minWidth: 14, maxWidth: 16, numFmt: '0' },
    { key: 'wins', header: 'Wins', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0' },
    { key: 'losses', header: 'Losses', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '0' },
    { key: 'winRate', header: 'Win %', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '0.0%' },
    { key: 'kills', header: 'Kills', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'deaths', header: 'Deaths', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'assists', header: 'Assists', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
    { key: 'diff', header: '+/-', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '+#,##0;-#,##0;0' },
    { key: 'kd', header: 'Team K/D', align: 'center', minWidth: 12, maxWidth: 14, numFmt: '0.00' },
    { key: 'avgPlayerKda', header: 'Avg Player K/DA', align: 'center', minWidth: 17, maxWidth: 20, numFmt: '0.00' },
    ...(showValorantCols
      ? [
          { key: 'plants', header: 'Plants', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
          { key: 'defuses', header: 'Defuses', align: 'center', minWidth: 11, maxWidth: 13, numFmt: '#,##0' },
          { key: 'aces', header: 'Aces', align: 'center', minWidth: 10, maxWidth: 12, numFmt: '#,##0' },
        ]
      : []),
  ];

  const dataStartRow = 5;
  const lastDataRow = dataStartRow + teamRows.length - 1;

  buildBannerAndHeaders(sheet, {
    title: `TEAM STANDINGS & COMBAT SUMMARY  —  ${meta.scopeTitle.toUpperCase()}`,
    subtitle: `Teams Tracked: ${teamRows.length}   |   Sorted by Map Win Rate, then Roster Avg K/DA`,
    columns,
    filterEndRow: lastDataRow,
  });

  teamRows.forEach((t, idx) => {
    const row = sheet.getRow(dataStartRow + idx);
    row.height = 23;
    row.values = columns.map((c) => t[c.key]);
    const isTop = t.rank === 1;
    const baseFill = isTop ? THEME.eliteFill : idx % 2 === 0 ? THEME.white : THEME.zebraLight;

    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.font = { name: 'Calibri', size: 10, color: { argb: THEME.textPrimary } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'center' };
      cell.border = { top: THIN_BORDER, bottom: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER };
      if (col.numFmt) cell.numFmt = col.numFmt;

      if (col.key === 'team' || col.key === 'rank') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: isTop ? THEME.eliteText : THEME.textPrimary } };
      } else if (col.key === 'diff') {
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: t.diff > 0 ? THEME.winText : t.diff < 0 ? THEME.lossText : THEME.textMuted },
        };
      } else if (col.key === 'avgPlayerKda') {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.purpleText } };
      }
    });
  });

  finalizeSheetLayout(sheet, columns, 4, lastDataRow);
}

/**
 * Generates and downloads a formatted multi-sheet Excel (.xlsx) report for match records.
 */
export async function exportMatchRecordsToExcel({
  records = [],
  tournamentName = 'All',
  gameFilter = 'All',
  fileNamePrefix,
} = {}) {
  if (!Array.isArray(records) || records.length === 0) {
    return false;
  }

  const workbook = createWorkbook();
  workbook.creator = 'Esports Analytics Platform';
  workbook.created = new Date();

  const distinctMaps = new Set(records.map(buildMapBucketKey));
  const distinctTeams = new Set(records.map((r) => String(r.team_name || '').trim()).filter(Boolean));
  const distinctPlayers = new Set(records.map((r) => String(r.ign || '').trim().toLowerCase()).filter(Boolean));
  const distinctGames = new Set(records.map((r) => String(r.game || 'VALORANT').trim().toUpperCase()).filter(Boolean));

  const scopeTitle = tournamentName && tournamentName !== 'All'
    ? tournamentName
    : 'All Tournaments';

  const gameScope = gameFilter && gameFilter !== 'All'
    ? gameFilter
    : Array.from(distinctGames).join(' & ') || 'All Games';

  const now = new Date();
  const meta = {
    scopeTitle,
    fallbackTournament: tournamentName && tournamentName !== 'All' ? tournamentName : 'Regular',
    gameScope,
    exportedAtDisplay: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    uniqueMapsCount: distinctMaps.size,
    teamsCount: distinctTeams.size,
    playersCount: distinctPlayers.size,
  };

  const playerAggregates = buildPlayerAggregates(records);

  writeMatchRecordsSheet(workbook, records, meta);
  writePlayerSummarySheet(workbook, records, meta, playerAggregates);
  writeMapMatrixSheet(workbook, records, meta, playerAggregates);
  writeTeamSummarySheet(workbook, records, meta, playerAggregates);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const tourneySlug = (tournamentName && tournamentName !== 'All' ? tournamentName : 'all_tournaments')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const basePrefix = fileNamePrefix || `match_records_${tourneySlug}`;
  const dateStamp = now.toISOString().slice(0, 10);

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${basePrefix}_${dateStamp}.xlsx`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return true;
}
