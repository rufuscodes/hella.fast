import crypto from 'node:crypto';

export const CATEGORIES = Object.freeze([
  { id: 'bayarea', label: 'Bay Area & Oakland', tag: '415 / 510', accent: '#FF4D1C' },
  { id: 'hiphop', label: '90s Hip-Hop & Flow', tag: 'MPC 808', accent: '#FFB800' },
  { id: 'jazz', label: 'Fillmore Jazz & Soul', tag: 'BLUE NOTE', accent: '#A855F7' },
  { id: 'science', label: 'Science Breakthroughs', tag: 'DISCOVERY', accent: '#00E5FF' },
  { id: 'texting', label: 'Speed Texting', tag: 'THUMBS UP', accent: '#00F59B' },
  { id: 'academy', label: 'Mavis Academy', tag: 'DRILLS', accent: '#F43F5E' }
]);

export const PROMPTS = Object.freeze([
  // --- BAY AREA & OAKLAND ---
  {
    id: 'bay_01',
    category: 'bayarea',
    title: 'Golden Gate Fogline',
    bpm: 96,
    difficulty: 'medium',
    text: 'Fog rolls under the Golden Gate cables at dawn while BART trains thunder out of the Transbay Tube into Oakland. From Lake Merritt drums to Mission Street murals, the Bay moves fast and builds its own rhythm.'
  },
  {
    id: 'bay_02',
    category: 'bayarea',
    title: 'Town Business 510',
    bpm: 102,
    difficulty: 'medium',
    text: 'Sunlight hits the Oakland cranes along the estuary as classic coupes cruise past Grand Lake Theater. Every corner carries stories of community grit, backyard funk, and independent builders turning sparks into culture.'
  },
  {
    id: 'bay_03',
    category: 'bayarea',
    title: 'Twin Peaks Midnight',
    bpm: 92,
    difficulty: 'hard',
    text: 'Up on Twin Peaks at midnight, Market Street stretches like a glowing runway toward the Bay Bridge lights. You can trace every neighborhood pulse from the Sunset dunes to the Berkeley hills in a single wide glance.'
  },
  {
    id: 'bay_04',
    category: 'bayarea',
    title: 'Hyphy Velocity',
    bpm: 110,
    difficulty: 'medium',
    text: 'Keep your wrists loose and your tempo sharp because the Bay never slows down for hesitant hands. Hit every syllable clean, ride the bassline through the corners, and cross the finish line hella fast.'
  },
  {
    id: 'bay_05',
    category: 'bayarea',
    title: 'Telegraph Avenue Vinyl',
    bpm: 94,
    difficulty: 'medium',
    text: 'Crate diggers along Telegraph Avenue flip through dusty soul sleeves and rare West Coast twelve-inch singles. One needle drop transforms a quiet afternoon into a masterclass in groove, timing, and sonic history.'
  },

  // --- 90s HIP-HOP & FLOW (Original rhythmic prose & golden-era craft) ---
  {
    id: 'hh_01',
    category: 'hiphop',
    title: 'Golden Era MPC',
    bpm: 93,
    difficulty: 'medium',
    text: 'Sixteen rubber pads, one dusty drum break, and a warm bass loop locked right in the pocket. In the nineties, producers chopped two seconds of vinyl soul into anthems that still shake trunks across every coast.'
  },
  {
    id: 'hh_02',
    category: 'hiphop',
    title: 'Freestyle Cypher Cadence',
    bpm: 98,
    difficulty: 'hard',
    text: 'Step inside the cipher with crisp diction, steady breath, and zero wasted motion on the keys. Internal rhymes snap like snare hits when your fingers anticipate the next measure before the beat even lands.'
  },
  {
    id: 'hh_03',
    category: 'hiphop',
    title: 'Turntable Precision',
    bpm: 104,
    difficulty: 'medium',
    text: 'Two direct-drive decks and a featherlight crossfader turn raw wax into a percussive instrument. Backspin the break, cue the horn stab on count one, and let the crowd feel every clean transition.'
  },
  {
    id: 'hh_04',
    category: 'hiphop',
    title: 'Cassette Tape Chronicles',
    bpm: 90,
    difficulty: 'easy',
    text: 'Dubbed mixtapes traveled from backpacks to boomboxes long before streaming playlists existed. You knew every track by heart, rewound the sharpest verses twice, and learned rhythm by listening closely.'
  },
  {
    id: 'hh_05',
    category: 'hiphop',
    title: 'West Coast Bounce',
    bpm: 95,
    difficulty: 'medium',
    text: 'High analog synth leads glide over deep sub-bass kicks while palm trees sway under a tangerine sunset. That unmistakable ninety-four groove proves that relaxed control always beats frantic speed.'
  },

  // --- FILLMORE JAZZ & SOUL ---
  {
    id: 'jazz_01',
    category: 'jazz',
    title: 'Harlem of the West',
    bpm: 108,
    difficulty: 'medium',
    text: 'During the golden decades of the Fillmore District, neon marquees lit up sidewalks packed with midnight listeners. Trumpet solos echoed down Geary Boulevard as bandstands blended swing, bebop, and deep California soul.'
  },
  {
    id: 'jazz_02',
    category: 'jazz',
    title: 'Pocket & Improvisation',
    bpm: 112,
    difficulty: 'hard',
    text: 'Great jazz typing feels just like a late-night quartet trading eights on a wooden stage. Ride cymbal shimmer keeps the pulse honest while unexpected syncopation turns ordinary sentences into fluid music.'
  },
  {
    id: 'jazz_03',
    category: 'jazz',
    title: 'Rhodes Midnight Chords',
    bpm: 84,
    difficulty: 'easy',
    text: 'Warm electric piano chords float over an upright bass walking patiently through minor sevenths. Breathe between phrases, relax your shoulders, and let clean accuracy carry your speed upward.'
  },
  {
    id: 'jazz_04',
    category: 'jazz',
    title: 'Oakland Funk Heritage',
    bpm: 106,
    difficulty: 'medium',
    text: 'Tight horn sections from the East Bay taught the world how to lock staccato brass directly onto a syncopated snare. Precision on the sixteenth note is what separates noise from pure unstoppable funk.'
  },

  // --- SCIENCE BREAKTHROUGHS & HISTORY ---
  {
    id: 'sci_01',
    category: 'science',
    title: 'CRISPR Gene Editing',
    bpm: 100,
    difficulty: 'hard',
    text: 'In labs overlooking the Berkeley hills, researchers decoded how bacterial enzymes recognize and snip viral sequences with molecular precision. Programmable CRISPR scissors opened a new chapter in biology and medicine.'
  },
  {
    id: 'sci_02',
    category: 'science',
    title: 'Voyager Golden Record',
    bpm: 96,
    difficulty: 'medium',
    text: 'Launched in 1977, Voyager carries a gold-plated copper record etched with Earth greetings, Chuck Berry guitar riffs, whale songs, and mathematical diagrams past the edge of our solar system into interstellar space.'
  },
  {
    id: 'sci_03',
    category: 'science',
    title: 'The Mother of All Demos',
    bpm: 102,
    difficulty: 'hard',
    text: 'Right here in San Francisco in December 1968, Douglas Engelbart demonstrated the computer mouse, hypertext links, video conferencing, and real-time collaborative editing decades before the modern web existed.'
  },
  {
    id: 'sci_04',
    category: 'science',
    title: 'Cosmic Microwave Echo',
    bpm: 94,
    difficulty: 'medium',
    text: 'Two radio astronomers trying to remove faint static from a horn antenna stumbled onto the oldest light in the universe. That uniform microwave afterglow confirmed the blazing early expansion of space itself.'
  },
  {
    id: 'sci_05',
    category: 'science',
    title: 'Photo 51 & Double Helix',
    bpm: 98,
    difficulty: 'hard',
    text: 'X-ray diffraction images captured by Rosalind Franklin revealed the unmistakable crisp cross pattern of helical DNA. Every living cell stores its blueprint in four paired chemical letters copied with astonishing fidelity.'
  },
  {
    id: 'sci_06',
    category: 'science',
    title: 'Apollo Guidance Code',
    bpm: 104,
    difficulty: 'medium',
    text: 'Margaret Hamilton and her engineering team designed priority-scheduled flight software that kept the lunar module stable when overloaded alarms fired seconds before touchdown on the Sea of Tranquility.'
  }
]);

// Speed Texting conversation sprints (short, punchy, realistic messages)
export const TEXTING_THREADS = Object.freeze([
  {
    id: 'txt_bart',
    title: 'Late Night BART Dash',
    sender: 'DJ Kiko (510)',
    messages: [
      { incoming: 'yo you making the last bart from embarcadero?', reply: 'running down the stairs right now hold the doors' },
      { incoming: 'train pulls into 19th st oakland in 8 mins', reply: 'bet grab the vinyl crate by the taco truck' },
      { incoming: 'soundcheck starts at 10 sharp dont lag', reply: 'already on the platform hella fast see you soon' },
      { incoming: 'bring the extra aux cable and headphones too', reply: 'packed both in my backpack plus backup batteries' }
    ]
  },
  {
    id: 'txt_studio',
    title: 'Oakland Beat Session',
    sender: 'Maya (Fillmore)',
    messages: [
      { incoming: 'just chopped a crazy 90s jazz sample on the mpc', reply: 'send the tempo so i can lay bass over it' },
      { incoming: 'locked at 94 bpm swing feels super smooth', reply: 'on my way to the studio with coffee and snacks' },
      { incoming: 'can you bring that rhodes patch from last week?', reply: 'yup saved it on the flash drive ready to roll' },
      { incoming: 'we dropping this tape before sunrise fr', reply: 'no doubt this mix is going straight platinum' }
    ]
  },
  {
    id: 'txt_lab',
    title: 'Berkeley Lab Sprint',
    sender: 'Dr. Chen',
    messages: [
      { incoming: 'did the telescope calibration finish cleanly?', reply: 'yes signal locked with zero drift across all sensors' },
      { incoming: 'awesome upload the spectrum logs before noon', reply: 'pushing the verified dataset to the archive now' },
      { incoming: 'team is celebrating at the plaza after lunch', reply: 'count me in bringing fresh sourdough from the ferry' }
    ]
  },
  {
    id: 'txt_squad',
    title: 'Lake Merritt Meetup',
    sender: 'Trey (Town)',
    messages: [
      { incoming: 'weather is wild sunny by the lake today', reply: 'grabbing my shades and heading over in five' },
      { incoming: 'everyone is near the pergola with the speaker', reply: 'copy that bringing cold lemonade and chess board' },
      { incoming: 'yo race me on hella fast when you get here', reply: 'you already know my thumbs stay undefeated' }
    ]
  }
]);

// Modern Mavis Beacon Academy structured lessons
export const ACADEMY_LESSONS = Object.freeze([
  {
    id: 'lesson_01',
    level: 1,
    title: '01. Home Row Pocket',
    focus: 'a s d f j k l ;',
    description: 'Lock your index fingers on F and J. Build relaxed 90s boom-bap cadence across the home row.',
    targetWpm: 35,
    text: 'asdf jkl; fjdk slaj ask dad fall lad flask jazz salad falls; a sad lad asks a fast jazz dad; all lads dash fast as jazz falls.'
  },
  {
    id: 'lesson_02',
    level: 2,
    title: '02. Top Row Reach (QWERTY)',
    focus: 'q w e r t y u i o p',
    description: 'Clean upward reaches without lifting your palms off the deck.',
    targetWpm: 45,
    text: 'we write quiet poetry over power wires; retro typewriters require crisp rhythm, pure focus, and effortless upward fingertip reach.'
  },
  {
    id: 'lesson_03',
    level: 3,
    title: '03. Bottom Row Grooves',
    focus: 'z x c v b n m , . /',
    description: 'Master tricky downward curls on Z, X, C, V, B, N, M with clean punctuation.',
    targetWpm: 50,
    text: 'vibrant saxophones, cosmic vinyl, and maximum jazz boxes move back and forth. combine calm breaths, crisp motions, and clean commas.'
  },
  {
    id: 'lesson_04',
    level: 4,
    title: '04. Bay Area Bigram Flow',
    focus: 'th he in er an re on at',
    description: 'High-frequency English bigrams woven into smooth SF & Oakland prose.',
    targetWpm: 65,
    text: 'the northern fog gathers over the shoreline while trains run under the water between eastern oakland and the heart of san francisco.'
  },
  {
    id: 'lesson_05',
    level: 5,
    title: '05. Science & Numbers Precision',
    focus: '0-9 Shift & Punctuation',
    description: 'Numbers, capitals, and scientific precision for coders and power typists.',
    targetWpm: 70,
    text: 'In 1968, 1,000+ engineers watched the first mouse demo; by 1977, Voyager 1 traveled 17.0 km/s past Jupiter (5.2 AU) into deep space!'
  },
  {
    id: 'lesson_06',
    level: 6,
    title: '06. Hella Fast Pro Sprint',
    focus: 'Full Keyboard Mastery',
    description: 'Full-speed Bay Area endurance run combining rhythm, rare keys, and capitalization.',
    targetWpm: 90,
    text: 'Zero hesitation: jazz quartets in the Fillmore, quantum breakthroughs across Berkeley, and 90s MPC drums shaking Oakland streets keep our reflexes razor-sharp.'
  }
]);

// Word bank for adaptive weak-key drill synthesis
const ADAPTIVE_WORDS = [
  'oakland', 'francisco', 'golden', 'bridge', 'merritt', 'bart', 'hyphy', 'bay', 'jazz', 'vinyl',
  'rhythm', 'groove', 'tempo', 'chord', 'snare', 'kick', 'bass', 'break', 'sample', 'mixtape',
  'cypher', 'turntable', 'rhodes', 'trumpet', 'saxophone', 'fillmore', 'mission', 'berkeley',
  'crispr', 'quantum', 'voyager', 'galaxy', 'photon', 'nebula', 'genome', 'apollo', 'orbit',
  'velocity', 'kinetic', 'cipher', 'matrix', 'vector', 'signal', 'pulse', 'spark', 'blaze',
  'quick', 'zephyr', 'quartz', 'pixel', 'vortex', 'jukebox', 'wax', 'funk', 'soul', 'electric',
  'reflex', 'cadence', 'sprint', 'trophy', 'legend', 'chrono', 'zero', 'zenith', 'syntax',
  'keyboard', 'thumb', 'pocket', 'studio', 'midnight', 'sunset', 'fogline', 'skyline', 'cable'
];

export function getPromptById(id) {
  return PROMPTS.find((p) => p.id === id) || ACADEMY_LESSONS.find((l) => l.id === id) || null;
}

export function getRandomPrompt(category = null) {
  let pool = PROMPTS;
  if (category && category !== 'all') {
    const filtered = PROMPTS.filter((p) => p.category === category);
    if (filtered.length > 0) pool = filtered;
  }
  const idx = crypto.randomInt(0, pool.length);
  return pool[idx];
}

export function getDailyChallenge(dateObj = new Date()) {
  const dateKey = dateObj.toISOString().slice(0, 10); // YYYY-MM-DD UTC
  const digest = crypto.createHash('sha256').update(`hella.fast:daily:${dateKey}`).digest();
  const idx = digest.readUInt32BE(0) % PROMPTS.length;
  const prompt = PROMPTS[idx];
  return {
    dateKey,
    promptId: prompt.id,
    title: `Daily Bay Challenge (${dateKey}) — ${prompt.title}`,
    category: prompt.category,
    bpm: prompt.bpm,
    text: prompt.text
  };
}

export function getRandomTextingThread(id = null) {
  if (id) {
    const found = TEXTING_THREADS.find((t) => t.id === id);
    if (found) return found;
  }
  return TEXTING_THREADS[crypto.randomInt(0, TEXTING_THREADS.length)];
}

export function generateAdaptiveDrill(weakKeys = []) {
  const cleaned = weakKeys
    .map((k) => String(k).toLowerCase())
    .filter((k) => /^[a-z]$/.test(k))
    .slice(0, 6);

  const targets = cleaned.length > 0 ? cleaned : ['q', 'z', 'x', 'p', 'v', 'b'];

  // Score words by how many weak keys they contain
  const scored = ADAPTIVE_WORDS.map((word) => {
    let score = 0;
    for (const ch of targets) {
      for (let i = 0; i < word.length; i++) {
        if (word[i] === ch) score += 2;
      }
    }
    return { word, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const topWords = scored.filter((s) => s.score > 0).slice(0, 24).map((s) => s.word);
  const pool = topWords.length >= 8 ? topWords : ADAPTIVE_WORDS;

  const chosen = [];
  for (let i = 0; i < 24; i++) {
    chosen.push(pool[crypto.randomInt(0, pool.length)]);
  }

  return {
    id: `adaptive_${targets.join('')}`,
    title: `Adaptive Weak-Key Drill (${targets.map((c) => c.toUpperCase()).join(' ')})`,
    focus: targets.join(' '),
    text: chosen.join(' ')
  };
}
