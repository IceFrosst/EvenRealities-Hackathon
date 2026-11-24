// What we count in the catalogue, grouped by hackathon track.
// Each pattern is matched twice by report.mjs: against the "headline" (name,
// tagline, tags) and against everything including the long description.
// Patterns use word boundaries so that "train" does not match "trainer" and
// "ton" does not match "button".

export const GROUPS = [
	{
		track: "Messaging & News",
		themes: [
			{ name: "Telegram", listed: true, pattern: /telegram/i },
			{ name: "Discord", listed: true, pattern: /\bdiscord\b/i },
			{ name: "Slack", listed: true, pattern: /\bslack\b/i },
			{ name: "WhatsApp, Signal, iMessage, SMS", pattern: /whatsapp|\bsignal\b(?! strength)|imessage|\bsms\b|\bwechat\b|\bline\b messenger|kakao/i },
			{ name: "Microsoft Teams", pattern: /\bteams\b/i },
			{ name: "News, RSS, digests", pattern: /\bnews\b|headlines|\brss\b|\bdigest\b|newsletter|daily brief|morning brief/i },
			{ name: "Social feeds (Reddit, X, Mastodon, Bluesky, Hacker News)", pattern: /reddit|twitter|\btweets?\b|mastodon|bluesky|hacker ?news|\bthreads\b/i },
			{ name: "Stream chat (Twitch, YouTube)", pattern: /twitch|youtube (live )?chat|stream chat/i },
		],
	},
	{
		track: "Crypto & DeFi",
		themes: [
			{ name: "Gram Wallet / TON", listed: true, pattern: /gram wallet|\bton\b|toncoin|ton connect/i },
			{ name: "Polymarket", listed: true, pattern: /polymarket/i },
			{ name: "Hyperliquid", listed: true, pattern: /hyperliquid/i },
			{ name: "Trust Wallet", listed: true, pattern: /trust wallet/i },
			{ name: "Crypto prices and tickers", pattern: /crypto|bitcoin|\bbtc\b|ethereum|\beth\b|solana|altcoin|memecoin|stablecoin|\busdt\b|\busdc\b/i },
			{ name: "Wallets and on-chain (balances, DeFi, swaps, NFTs)", pattern: /\bwallets?\b|\bdefi\b|on-?chain|\bdex\b|\bswaps?\b|staking|\bnfts?\b|web3|blockchain/i },
			{ name: "Prediction markets and betting odds", pattern: /prediction markets?|kalshi|\bodds\b|betting|\bbets?\b/i },
			{ name: "Perpetuals, liquidation, funding", pattern: /\bperps?\b|perpetuals?|liquidation|funding rate/i },
		],
	},
	{
		track: "Exchanges & Stocks",
		themes: [
			{ name: "Binance", listed: true, pattern: /binance/i },
			{ name: "OKX", listed: true, pattern: /\bokx\b/i },
			{ name: "Bybit", listed: true, pattern: /bybit/i },
			{ name: "Coinbase", listed: true, pattern: /coinbase/i },
			{ name: "Interactive Brokers", listed: true, pattern: /interactive brokers|\bibkr\b/i },
			{ name: "Other named exchanges and brokers", pattern: /kraken|robinhood|alpaca|kucoin|upbit|bitget|\bmexc\b|etoro|schwab|fidelity|trading ?212|tradingview/i },
			{ name: "Stocks and market tickers", pattern: /\bstocks?\b|stock market|\bmarkets?\b|\btickers?\b|nasdaq|\betfs?\b|forex|equities|\bindices\b/i },
			{ name: "Trading tools (orders, positions, PnL, portfolio)", pattern: /\btrad(e|es|er|ers|ing)\b|\borders?\b (book|entry|ticket)|\bpositions?\b|\bpnl\b|p&l|portfolio/i },
			{ name: "Banking and budgets", pattern: /\bbank(ing)?\b|\bbudget(s|ing)?\b|personal finance|\bexpenses?\b|\bspending\b/i },
		],
	},
	{
		track: "AI Assistants & Work",
		themes: [
			{ name: "Claude", listed: true, pattern: /\bclaude\b|anthropic/i },
			{ name: "ChatGPT", listed: true, pattern: /chatgpt|openai|\bgpt\b/i },
			{ name: "OpenRouter", listed: true, pattern: /openrouter/i },
			{ name: "Notion", listed: true, pattern: /\bnotion\b/i },
			{ name: "Gmail", listed: true, pattern: /gmail/i },
			{ name: "Google Calendar", listed: true, pattern: /google calendar|\bgcal\b/i },
			{ name: "Google Drive, Docs, Sheets", listed: true, pattern: /google (drive|docs|sheets|slides|workspace)/i },
			{ name: "Coding-agent remotes (Claude Code, Codex, Cursor)", pattern: /claude code|\bcodex\b|\bcursor\b|coding agents?|opencode|gemini cli|\bterminal\b/i },
			{ name: "General AI assistants and agents", pattern: /\bassistants?\b|\bagents?\b|agentic|copilot|\bllms?\b|ai chat|chatbot/i },
			{ name: "Email (any provider)", pattern: /e-?mails?\b|\binbox\b|outlook|\bmail\b/i },
			{ name: "Calendars and agendas (any provider)", pattern: /calendars?\b|\bagenda\b|\bschedule\b|next meeting/i },
			{ name: "Meetings (notes, transcripts, live cues)", pattern: /\bmeetings?\b|transcri(pt|be|ption)|conversation cues|\bminutes\b/i },
			{ name: "Tasks and to-dos", pattern: /\btasks?\b|to-?dos?\b|todoist|ticktick|\breminders?\b|checklists?/i },
			{ name: "Notes and personal knowledge", pattern: /\bnotes?\b|obsidian|second brain|knowledge ?base|evernote|\bmemos?\b/i },
			{ name: "Developer work tools (GitHub, GitLab, Jira, Linear)", pattern: /github|gitlab|\bjira\b|\blinear\b|atlassian|pull requests?|merge requests?/i },
			{ name: "Dashboards and notification hubs", pattern: /dashboard|notifications?\b|command center|at a glance hud/i },
		],
	},
	{
		track: "Proven on other glasses (no camera needed)",
		themes: [
			{ name: "Live captions and subtitles", pattern: /captions?\b|subtitles?\b|hard of hearing|\bdeaf\b/i },
			{ name: "Live translation", pattern: /translat(e|es|or|ion|ing)\b|interpreter/i },
			{ name: "Teleprompter and speaker notes", pattern: /teleprompt|prompter|speaker notes|presentation notes|presenter notes/i },
			{ name: "Navigation and directions", pattern: /navigat(e|ion)\b|turn-by-turn|\bdirections\b/i },
			{ name: "Public transport departures", pattern: /\btransit\b|departures?\b|\bbus(es)?\b|\btrains?\b|\bmetro\b|\btram\b|subway|timetable/i },
			{ name: "Flash cards and language learning", pattern: /flash ?cards?|\bvocab|language learning|learn (a )?languages?|\banki\b/i },
			{ name: "Music: lyrics, chords, sheet music", pattern: /\blyrics\b|\bchords?\b|sheet music|songbook|setlist|\btabs\b/i },
			{ name: "Fitness, running, cycling", pattern: /\bworkouts?\b|\bfitness\b|\brunning\b|\bcycling\b|\bstrava\b|\bgarmin\b|heart rate|\bgym\b/i },
			{ name: "Speaking, interview and sales coaching", pattern: /public speaking|speaking coach|filler words?|interview|sales (coach|mentor|copilot|lines)|\bpitch(es)? (coach|practice)|negotiat/i },
			{ name: "Fact check and debate", pattern: /fact.?check|\bdebat(e|er|ing)\b|counterpoints?|rebuttal/i },
			{ name: "Safety and emergency", pattern: /fall detect|\bemergency\b|\bsos\b|personal safety|emergency contacts?/i },
			{ name: "Health and care work", pattern: /\bpatients?\b|\bnurs(e|es|ing)\b|caregivers?|\bclinic(al)?\b|medication|\bpills?\b|first aid|\bcpr\b/i },
			{ name: "Hospitality and service staff", pattern: /restaurant|\bwaiters?\b|service queue|front of house|\bbarista\b|\bhospitality\b|table service/i },
			{ name: "Dance and choreography", pattern: /choreograph|\bdance\b|\bdancing\b/i },
			{ name: "Shopping lists", pattern: /shopping list|grocery|groceries/i },
			{ name: "Price comparison and product research", pattern: /price compar|compare prices|product research|product reviews|best price|\bdeals\b/i },
			{ name: "Accessibility beyond captions", pattern: /accessib|low vision|\bblind\b|dyslex|\badhd\b|autis|sign language/i },
		],
	},
];

// Signals that an app charges or shifts cost to the user. Keyword matches on
// the description; they find mentions, they do not verify a price.
export const PAID = /subscription|subscribe\b|\bpremium\b|\b(pro|plus) (plan|tier|version|adds|includes|unlocks|features?)\b|free trial|days? free|\$\s?\d|€\s?\d|£\s?\d|per month|\/ ?mo(nth)?\b|in-app purchase|one-time purchase|lifetime (license|access)|license key|upgrade to/i;
export const BRING_YOUR_OWN_KEY = /your own (\w+ ){0,3}(api )?keys?\b|bring your own (key|api)|\bbyok\b|needs? (your|an?) (\w+ )?(api )?key|api key/i;
// Signals that an app lets the wearer act, not only look.
export const WRITES = /\brepl(y|ies|ying)\b|\bsend(s|ing)?\b|\bapprov(e|es|al|ing)\b|\bcompose\b|\bdictat(e|es|ion|ing)\b|\bcreate (a |an |new )?(task|note|event|order|reminder)|\badd (a |an )?(task|note|event|item|reminder)|\bplace (a |an )?(order|bet|trade)|check (it |them )?off|mark (as )?(done|read|complete)|\barchive\b|\bbook(s|ing)? (a|an|your)\b/i;
