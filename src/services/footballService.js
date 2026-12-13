/**
 * Football Service — Standings, Schedule (Jadwal), & Results (Hasil)
 * Sumber: ESPN API & OneFootball
 */

import { footballCache } from '../utils/quickCache.js';

const LEAGUES = [
  { code: 'eng.1', name: 'Premier League (Inggris)', slug: 'premier-league-9', aliases: ['inggris', 'epl', 'pl', 'premier league', 'premier'] },
  { code: 'esp.1', name: 'La Liga (Spanyol)', slug: 'laliga-10', aliases: ['spanyol', 'laliga', 'la liga'] },
  { code: 'ita.1', name: 'Serie A (Italia)', slug: 'serie-a-13', aliases: ['italia', 'italy', 'serie a', 'seriea'] },
  { code: 'ger.1', name: 'Bundesliga (Jerman)', slug: 'bundesliga-1', aliases: ['jerman', 'german', 'bundesliga'] },
  { code: 'fra.1', name: 'Ligue 1 (Prancis)', slug: 'ligue-1-23', aliases: ['prancis', 'france', 'ligue 1', 'ligue1', 'league 1'] },
  { code: 'uefa.champions', name: 'UEFA Champions League', slug: 'uefa-champions-league-5', aliases: ['ucl', 'champions', 'liga champions', 'liga champion'] }
];

function sliceJSONArray(str, startIdx) {
  if (str[startIdx] !== '[') return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = startIdx; i < str.length; i++) {
    const c = str[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (depth === 0) return str.substring(startIdx, i + 1);
    }
  }
  return null;
}

export class FootballService {
  /**
   * Menormalisasi objek info liga
   */
  static resolveLeague(input) {
    if (!input) return LEAGUES[0];
    const key = String(input).trim().toLowerCase();
    for (const l of LEAGUES) {
      if (key === l.code || key === l.slug || l.aliases.includes(key)) {
        return l;
      }
    }
    return LEAGUES[0];
  }

  /**
   * Daftar seluruh liga yang didukung
   */
  static getSupportedLeagues() {
    return LEAGUES.map(l => ({ code: l.code, name: l.name, slug: l.slug }));
  }

  /**
   * 1. Klasemen Liga (Standings) via ESPN
   */
  static async getStandings(leagueInput) {
    const league = this.resolveLeague(leagueInput);
    const cacheKey = `football:standings:${league.code}`;
    const cached = footballCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    const url = `https://site.web.api.espn.com/apis/v2/sports/soccer/${league.code}/standings`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0.0.0 Safari/537.36'
      },
      signal: AbortSignal.timeout(6000)
    });

    if (!res.ok) {
      throw new Error(`ESPN Standings error: HTTP ${res.status}`);
    }

    const json = await res.json();
    const standings = json?.children?.[0]?.standings;
    if (!standings || !Array.isArray(standings.entries)) {
      throw new Error(`Data klasemen tidak ditemukan untuk liga ${league.name}`);
    }

    const season = standings.season ? `${standings.season}-${((standings.season + 1) % 100).toString().padStart(2, '0')}` : '';

    const rows = standings.entries.map((entry, idx) => {
      const t = entry.team || {};
      const statsMap = {};
      (entry.stats || []).forEach((s) => {
        statsMap[s.name] = s.displayValue;
      });

      return {
        position: idx + 1,
        team_id: t.id,
        team_name: t.displayName || t.shortDisplayName || t.abbreviation || 'Unknown',
        logo_url: t.logos?.[0]?.href || '',
        played: statsMap.gamesPlayed || '0',
        won: statsMap.wins || '0',
        drawn: statsMap.ties || '0',
        lost: statsMap.losses || '0',
        goals_for: statsMap.pointsFor || '0',
        goals_against: statsMap.pointsAgainst || '0',
        goal_difference: statsMap.pointDifferential || '0',
        points: statsMap.points || '0',
        zone: entry.note?.description || ''
      };
    });

    const response = {
      success: true,
      league_code: league.code,
      league_name: league.name,
      season,
      total_teams: rows.length,
      standings: rows
    };
    footballCache.set(cacheKey, response, 300); // 5 menit
    return response;
  }

  /**
   * Helper Scrape OneFootball sections (tab: 'fixtures' atau 'results')
   */
  static async fetchOneFootballMatches(slug, tab) {
    const res = await fetch(`https://onefootball.com/en/competition/${slug}/${tab}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      signal: AbortSignal.timeout(4000)
    });

    if (!res.ok) {
      throw new Error(`OneFootball HTTP ${res.status}`);
    }

    const html = await res.text();
    const marker = '"matchCards":[';
    let pos = 0;
    const allCards = [];

    while ((pos = html.indexOf(marker, pos)) !== -1) {
      const startArr = pos + marker.length - 1;
      const arrStr = sliceJSONArray(html, startArr);
      if (arrStr) {
        try {
          const cards = JSON.parse(arrStr);
          if (Array.isArray(cards)) {
            allCards.push(...cards);
          }
        } catch {}
        pos = startArr + arrStr.length;
      } else {
        pos += marker.length;
      }
    }

    return allCards.map((c) => {
      const isFinished = c.period === 11 || (c.timePeriod || '').toLowerCase().includes('ft') || (c.timePeriod || '').toLowerCase().includes('full');
      return {
        id: c.link ? c.link.split('/').pop() : '',
        kickoff: c.kickoff || '',
        time_period: c.timePeriod || (isFinished ? 'Full time' : 'Scheduled'),
        status: isFinished ? 'Finished' : (c.period === 1 ? 'Scheduled' : 'Live'),
        link: c.link ? `https://onefootball.com${c.link}` : '',
        home_team: {
          name: c.homeTeam?.name || 'Home',
          score: c.homeTeam?.score || '',
          logo: c.homeTeam?.imageObject?.path || ''
        },
        away_team: {
          name: c.awayTeam?.name || 'Away',
          score: c.awayTeam?.score || '',
          logo: c.awayTeam?.imageObject?.path || ''
        }
      };
    });
  }

  /**
   * 2. Jadwal Pertandingan (Schedule / Fixtures)
   */
  static async getSchedule(leagueInput) {
    const league = this.resolveLeague(leagueInput);
    const cacheKey = `football:schedule:${league.code}`;
    const cached = footballCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    // 1. OneFootball Fixtures (Utama ala wabot-go)
    try {
      const matches = await this.fetchOneFootballMatches(league.slug, 'fixtures');
      if (matches.length > 0) {
        const response = {
          success: true,
          type: 'schedule',
          source: 'onefootball',
          league_code: league.code,
          league_name: league.name,
          count: matches.length,
          schedule: matches
        };
        footballCache.set(cacheKey, response, 180); // 3 menit
        return response;
      }
    } catch {}

    // 2. Fallback ESPN Scoreboard
    const espnRes = await this.getEspnMatches(league.code);
    const upcoming = (espnRes.matches || []).filter(m => !m.is_completed);

    const response = {
      success: true,
      type: 'schedule',
      source: 'espn',
      league_code: league.code,
      league_name: league.name,
      count: upcoming.length,
      schedule: upcoming
    };
    footballCache.set(cacheKey, response, 180);
    return response;
  }

  /**
   * 3. Hasil Pertandingan (Results)
   */
  static async getResults(leagueInput) {
    const league = this.resolveLeague(leagueInput);
    const cacheKey = `football:results:${league.code}`;
    const cached = footballCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    // 1. OneFootball Results (Utama ala wabot-go)
    try {
      const matches = await this.fetchOneFootballMatches(league.slug, 'results');
      if (matches.length > 0) {
        const response = {
          success: true,
          type: 'results',
          source: 'onefootball',
          league_code: league.code,
          league_name: league.name,
          count: matches.length,
          results: matches
        };
        footballCache.set(cacheKey, response, 180); // 3 menit
        return response;
      }
    } catch {}

    // 2. Fallback ESPN Scoreboard
    const espnRes = await this.getEspnMatches(league.code);
    const finished = (espnRes.matches || []).filter(m => m.is_completed);

    const response = {
      success: true,
      type: 'results',
      source: 'espn',
      league_code: league.code,
      league_name: league.name,
      count: finished.length,
      results: finished
    };
    footballCache.set(cacheKey, response, 180);
    return response;
  }

  /**
   * Helper ESPN Scoreboard
   */
  static async getEspnMatches(leagueCode) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${leagueCode}/scoreboard`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) {
      throw new Error(`ESPN Scoreboard error: HTTP ${res.status}`);
    }
    const json = await res.json();
    const events = json?.events || [];

    const matches = events.map((ev) => {
      const comp = ev.competitions?.[0] || {};
      const competitors = comp.competitors || [];
      const home = competitors.find((c) => c.homeAway === 'home') || {};
      const away = competitors.find((c) => c.homeAway === 'away') || {};
      const status = ev.status?.type || {};

      return {
        id: ev.id,
        kickoff: ev.date,
        time_period: status.detail || status.description || 'Scheduled',
        status: status.completed ? 'Finished' : (status.state === 'in' ? 'Live' : 'Scheduled'),
        is_completed: Boolean(status.completed),
        is_live: status.state === 'in',
        home_team: {
          name: home.team?.displayName || 'Home',
          logo: home.team?.logo || '',
          score: home.score || ''
        },
        away_team: {
          name: away.team?.displayName || 'Away',
          logo: away.team?.logo || '',
          score: away.score || ''
        },
        venue: comp.venue?.fullName || ''
      };
    });

    return {
      league_code: leagueCode,
      matches
    };
  }
}
