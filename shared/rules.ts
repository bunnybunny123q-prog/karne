import {
  GAME_CONFIG,
  clamp,
  type Difficulty,
  type KeeperInput,
  type KickRecord,
  type MatchScoreState,
  type PlayerSlot,
  type ShotInput,
  type ShotOutcome,
} from './constants.js';

export function createInitialMatchState(startingShooter: PlayerSlot = 0): MatchScoreState {
  return {
    scores: [0, 0],
    kicksTaken: [0, 0],
    history: [],
    phase: 'regulation',
    winner: null,
    currentShooter: startingShooter,
    turnNumber: 0,
    roundPair: 1,
  };
}

/**
 * Applies a completed kick outcome to the shootout state machine and evaluates
 * early mathematical victory during regulation and sudden death resolution.
 */
export function applyKickResult(
  state: MatchScoreState,
  outcome: ShotOutcome,
  hitPost: boolean,
  timeout = false
): MatchScoreState {
  const shooter = state.currentShooter;
  const scores: [number, number] = [state.scores[0], state.scores[1]];
  const kicksTaken: [number, number] = [state.kicksTaken[0], state.kicksTaken[1]];

  kicksTaken[shooter] += 1;
  if (outcome === 'goal') {
    scores[shooter] += 1;
  }

  const record: KickRecord = {
    round: state.roundPair,
    shooterSlot: shooter,
    outcome,
    hitPost,
    timeout: timeout || undefined,
  };
  const history = [...state.history, record];

  const reg = GAME_CONFIG.REGULATION_KICKS;
  let phase: MatchScoreState['phase'] = state.phase;
  let winner: PlayerSlot | null = null;

  if (phase === 'regulation') {
    const rem0 = reg - kicksTaken[0];
    const rem1 = reg - kicksTaken[1];

    if (scores[0] > scores[1] + rem1) {
      winner = 0;
      phase = 'finished';
    } else if (scores[1] > scores[0] + rem0) {
      winner = 1;
      phase = 'finished';
    } else if (kicksTaken[0] >= reg && kicksTaken[1] >= reg) {
      if (scores[0] > scores[1]) {
        winner = 0;
        phase = 'finished';
      } else if (scores[1] > scores[0]) {
        winner = 1;
        phase = 'finished';
      } else {
        phase = 'sudden_death';
      }
    }
  } else if (phase === 'sudden_death') {
    // Only decide winner after both players have taken the same number of kicks
    if (kicksTaken[0] === kicksTaken[1]) {
      if (scores[0] > scores[1]) {
        winner = 0;
        phase = 'finished';
      } else if (scores[1] > scores[0]) {
        winner = 1;
        phase = 'finished';
      }
    }
  }

  const nextShooter: PlayerSlot = shooter === 0 ? 1 : 0;
  const nextTurn = state.turnNumber + 1;
  const nextPair = Math.floor(nextTurn / 2) + 1;

  return {
    scores,
    kicksTaken,
    history,
    phase,
    winner,
    currentShooter: nextShooter,
    turnNumber: nextTurn,
    roundPair: nextPair,
  };
}

export function generateRandomShot(): ShotInput {
  const targetX = (Math.random() * 2 - 1) * 1.55;
  const targetY = 0.45 + Math.random() * 1.7;
  const power = 0.48 + Math.random() * 0.34;
  const spin = (Math.random() * 2 - 1) * 0.45;
  return {
    targetX: Number(clamp(targetX, -1.75, 1.75).toFixed(2)),
    targetY: Number(clamp(targetY, 0.35, 2.35).toFixed(2)),
    power: Number(power.toFixed(2)),
    spin: Number(spin.toFixed(2)),
  };
}

export function generateRandomKeeperDive(): KeeperInput {
  const zones = [-2.5, -1.25, 0, 1.25, 2.5];
  const base = zones[Math.floor(Math.random() * zones.length)];
  const diveX = base + (Math.random() - 0.5) * 0.6;
  const diveY = 0.55 + Math.random() * 1.35;
  return {
    diveX: Number(clamp(diveX, -1.65, 1.65).toFixed(2)),
    diveY: Number(clamp(diveY, 0.35, 2.2).toFixed(2)),
  };
}

export function generateAIShot(difficulty: Difficulty): ShotInput {
  if (difficulty === 'easy') {
    // Frequently shoots near middle or occasionally wide
    const missChance = Math.random() < 0.16;
    if (missChance) {
      return {
        targetX: (Math.random() < 0.5 ? -1 : 1) * (3.95 + Math.random() * 0.9),
        targetY: 0.9 + Math.random() * 1.4,
        power: 0.6 + Math.random() * 0.35,
        spin: (Math.random() - 0.5) * 0.5,
      };
    }
    return {
      targetX: (Math.random() * 2 - 1) * 2.25,
      targetY: 0.45 + Math.random() * 1.25,
      power: 0.4 + Math.random() * 0.28,
      spin: (Math.random() - 0.5) * 0.35,
    };
  }

  if (difficulty === 'medium') {
    const missChance = Math.random() < 0.08;
    if (missChance) {
      return {
        targetX: (Math.random() < 0.5 ? -1 : 1) * (3.8 + Math.random() * 0.5),
        targetY: 1.5 + Math.random() * 1.15,
        power: 0.78 + Math.random() * 0.2,
        spin: (Math.random() - 0.5) * 0.7,
      };
    }
    const side = Math.random() < 0.5 ? -1 : 1;
    const isCenter = Math.random() < 0.16;
    return {
      targetX: isCenter ? (Math.random() - 0.5) * 0.9 : side * (1.8 + Math.random() * 1.35),
      targetY: 0.38 + Math.random() * 1.65,
      power: 0.56 + Math.random() * 0.24,
      spin: -side * (0.15 + Math.random() * 0.45),
    };
  }

  // Hard: picks corners with curling shots in the accuracy sweet spot
  const side = Math.random() < 0.5 ? -1 : 1;
  const high = Math.random() < 0.58;
  return {
    targetX: side * (2.65 + Math.random() * 0.72),
    targetY: high ? 1.55 + Math.random() * 0.62 : 0.36 + Math.random() * 0.45,
    power: 0.66 + Math.random() * 0.13,
    spin: -side * (0.25 + Math.random() * 0.5),
  };
}

export function generateAIKeeperDive(difficulty: Difficulty, incomingShot: ShotInput): KeeperInput {
  if (difficulty === 'easy') {
    // Mostly random guess, occasionally gets direction right
    if (Math.random() < 0.28) {
      return {
        diveX: clamp(incomingShot.targetX * 0.72 + (Math.random() - 0.5) * 0.55, -1.6, 1.6),
        diveY: clamp(incomingShot.targetY * 0.8 + (Math.random() - 0.5) * 0.8, 0.35, 2.0),
      };
    }
    return generateRandomKeeperDive();
  }

  if (difficulty === 'medium') {
    if (Math.random() < 0.48) {
      return {
        diveX: clamp(incomingShot.targetX + (Math.random() - 0.5) * 0.52, -1.65, 1.65),
        diveY: clamp(incomingShot.targetY + (Math.random() - 0.5) * 0.75, 0.35, 2.15),
      };
    }
    return generateRandomKeeperDive();
  }

  // Hard: strong anticipation, still beatable by corners & curves
  if (Math.random() < 0.68) {
    return {
      diveX: clamp(incomingShot.targetX + (Math.random() - 0.5) * 0.38, -1.72, 1.72),
      diveY: clamp(incomingShot.targetY + (Math.random() - 0.5) * 0.55, 0.35, 2.25),
    };
  }
  const wrongSide = incomingShot.targetX >= 0 ? -1 : 1;
  return {
    diveX: clamp(wrongSide * (0.75 + Math.random() * 0.75), -1.65, 1.65),
    diveY: clamp(0.6 + Math.random() * 1.2, 0.35, 2.1),
  };
}
