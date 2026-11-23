// Search terms for the catalogue scan, grouped by hackathon track, plus terms
// for the two existing projects we might adapt (explaining things, inspection).

const messaging = `telegram tele tg gram discord slack whatsapp signal imessage sms messenger messages message
messaging messanger chat chats dm inbox notification notifications notify teams wechat line kakao kakaotalk viber
matrix irc beeper twitter tweet mastodon bluesky threads reddit social socials feed rss news headlines digest
brief briefing newsletter podcast channel channels community group groups reply replies respond unread triage
bot bots twitch youtube comments livestream farcaster nostr`;

const crypto = `crypto cryptocurrency bitcoin btc ethereum eth solana ton toncoin wallet wallets metamask phantom
defi dex swap uniswap token tokens coin coins memecoin nft blockchain web3 onchain polymarket prediction
predictions odds bet betting kalshi hyperliquid perp perps perpetual futures funding liquidation staking yield
airdrop gas usdt usdc stablecoin portfolio balance pnl whale kraken dexscreener coingecko coinmarketcap`;

const exchanges = `binance okx bybit coinbase ibkr broker brokerage exchange exchanges stock stocks shares equities
ticker tickers market markets trading trade trader trades order orders position positions price prices alert
alerts chart charts candles candlestick watchlist robinhood etf forex fx options nasdaq dow earnings dividend
invest investing investment finance financial bank banking budget money tradingview alpaca margin spot kucoin
bitget mexc upbit`;

const work = `claude anthropic chatgpt gpt openai openrouter gemini llm ai assistant agent agents agentic copilot
mcp notion google gmail mail email emails outlook calendar calendars agenda schedule meeting meetings event
events drive docs doc sheets slides workspace tasks task todo reminders reminder notes note memo transcribe
transcription transcript captions summary summarize recap knowledge brain obsidian evernote onenote todoist
ticktick things trello asana jira linear github atlassian confluence microsoft teams zoom meet crm salesforce
hubspot contacts people linkedin productivity work office focus pomodoro timer translate translation
teleprompter prompter presentation voice dictation speech coach interview sales negotiation memory recall
search perplexity wikipedia`;

const ownProjects = `explain explanation learn learning education physics science tutor study flashcards quiz
homework kids museum curiosity how why inspection inspect checklist field maintenance repair safety technician
construction audit camera photo vision image scan ocr identify recognize 3d diagram drawing sketch model
property room building defect hazard walkthrough`;

const phrases = [
	"gram wallet",
	"trust wallet",
	"interactive brokers",
	"prediction market",
	"paper trading",
	"second brain",
	"to-do",
	"hacker news",
	"mini app",
	"work order",
	"google calendar",
	"google drive",
	"google docs",
	"home assistant",
	"smart home",
	"speech to text",
];

const words = (block) => block.split(/\s+/).filter(Boolean);

export const TRACK_KEYWORDS = {
	"Messaging & News": words(messaging),
	"Crypto & DeFi": words(crypto),
	"Exchanges & Stocks": words(exchanges),
	"AI Assistants & Work": words(work),
	"Own projects (explaining, inspection)": words(ownProjects),
};

export const KEYWORDS = [...Object.values(TRACK_KEYWORDS).flat(), ...phrases];
