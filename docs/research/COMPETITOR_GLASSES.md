# Competitor glasses: apps in production and hackathon winners elsewhere

Date: 2026-11-24. Three read-only web researchers (explorer agents, Claude Sonnet 5.5) each covered one area; their reports are reproduced in full below. The first section is the orchestrator's summary and a cross-check against the Even Hub catalogue.

**Reliability.** Coverage is partial. Devpost, LinkedIn and the Junction challenge page blocked the researchers, so many hackathon rows rest on search snippets and are marked "unverified" in the reports. No platform publishes usage rankings, so "most used" is not established anywhere. Treat this as a map of what exists, not a ranking.

## Summary

1. **The camera-free features every platform ships are the same five, and Even Hub already has all of them in numbers.** Live captions, live translation, teleprompter, notes and navigation appear on Mentra, Rokid, Halliday, RayNeo and Meta. In the Even Hub scan (960 of roughly 1,000 apps, matched on name and tagline): 8 caption apps, 19 translation, 14 teleprompter or speaker notes, 49 navigation or transit, 16 calendar.
2. **Even Realities has said these will not win.** The page for its earlier G2 challenge at LA Hacks 2026 (opened by the researcher) says teleprompters, translators and note-takers "won't stand out", and suggests entertainment, music, travel, health, education and lifestyle.
3. **Winners of that earlier Even challenge were narrow tools for one job** (from Even Realities' LinkedIn, snippet only, unverified): 1st a restaurant-staff tool (tasks, table needs, timing), 2nd a fitness-choreography coach, 3rd agents that search, compare prices and summarize reviews. Repeating one of these is a copy risk.
4. **Most winners on other brands need a camera.** Of the 33 hackathon projects found, about two thirds depend on a camera (face or object recognition, spatial overlays, sign-language recognition). These cannot be rebuilt on G2 except through the phone camera.
5. **Meta's developer platform is closed to most developers.** Publishing is limited to selected partners and there is no public app directory, so there is no list of Meta apps to copy from. Meta's own camera-free features are navigation, messaging, calendar controls (accept, decline, join), mirrored notifications and captions.

## Camera-free ideas proven elsewhere, checked against Even Hub

Counts are apps in the Even Hub scan whose name or tagline matches. The scan covers roughly 960 of 1,000 or more apps and has not read descriptions, so a low count means "not found by name", not "does not exist".

| Idea | Proven on | Even Hub apps found | Notes |
|---|---|---|---|
| Live captions | Mentra, Rokid, Meta | 8 | Glass Caption, Open Caption, Hear, SubCue |
| Live translation | Mentra, Rokid, Halliday, RayNeo | 19 | Most common feature everywhere |
| Teleprompter, speaker notes | Mentra, Rokid, Halliday | 14 | |
| Navigation, transit departures | Meta, Rokid, Vuzix | 49 | Navigaze is in Trending |
| Flash cards, language learning | Mentra | 14 | |
| Sheet music, chords, lyrics | Mentra hackathon 1st (Augmented Chords, on G1) | 25 | |
| Meeting notes, conversation cues | Mentra Merge and Notes, Halliday, Aside (Junction) | 24 | Conversate ++, AI Second Brain, AI Assistant, IRIS |
| Running and cycling stats | Mentra Dash | several | Luvolt Move, ER Workout, Trainer |
| Calendar: accept, decline, join | Meta first-party | 16 calendar apps | Mostly viewers by tagline; whether any accepts or declines is not checked |
| Interview, sales, recruiter prep | Booth Brief (LA Hacks sponsor prize, unverified) | about 5 | Interview Trainer, PitchLens, Prospirio Hub, saleseye |
| Restaurant or service-staff tool | Even LA Hacks 1st | 1 | ER Copilot ("run your service queue") |
| Debate counterpoints, fact check | Mentra hackathon 3rd (Proactive Debater) | 1 | G2 Fact Check |
| Speaking or social-cue coach (pace, filler words, anxiety) | Snap showcase winners SoftEyes and SpeakEasy AR (camera versions) | 0 | Not found by name. A microphone-only version is the researcher's inference, not a proven product |
| Safety: fall detection, check-in, emergency alert | Safy (Junction entry, no prize stated) | 0 | The two "check-in" matches are Swarm location check-ins |
| Dance or choreography coach | Even LA Hacks 2nd | 0 | Copy risk: it placed in Even's own contest |
| Care and clinical workflows (alarms to nearest caregiver, medication) | Snap hackathon 2nd (AR hospital alarm) | 2 | PillsG2, MedSpeak G2 |
| Accessibility beyond captions (speech to text for deaf users in conversation, ADHD aids) | SignBridge (Snap, 3rd) | 1 | NEXCORE Focus |
| Context modes (quiet in a meeting, saves decisions afterwards) | Moda (Junction entry, no prize) | 0 by name | Overlaps with the meeting-notes apps above |

## What this means for the Heads Up hackathon

- Heads Up requires the core integration on a listed app (Telegram, Discord, Slack, wallets, exchanges, Claude, ChatGPT, OpenRouter, Notion, Google Workspace). Most of the open gaps above (speaking coach, safety check-in, choreography, care workflows) do not naturally sit on one of those apps, so they fit the catalogue better than they fit this hackathon. They could enter Track 04 only with Claude or ChatGPT genuinely at the core, as the listed phone-repair assistant does.
- Heads Up weights "read and write" at 25% and judges it first. Captions, translation, tickers and viewers are read-only. The ideas above that include an action are: calendar accept, decline or move; meeting mode that files decisions and tasks afterwards; agent research that ends in a saved shortlist; service-staff task completion.
- The two signals from Even Realities itself agree: its LA Hacks page discouraged generic utilities, and its winners were specific to one job and one moment.
- Related to WonderWhy: CurioCity (captures objects and makes AI learning cards) won 1st at Snap's Reality Hack at AWE in June 2026, so the "point at an object and learn" idea has been rewarded elsewhere, on a camera platform. The Junction 2026 Meta challenge winner is reported as team "Saunamaxxed"; the project itself was not identified.

---

# Appendix A: Meta glasses (researcher report, verbatim)

## Findings

Coverage is partial. Devpost, LinkedIn and the Junction challenge page would not load for me (Cloudflare block, login wall, and a redirect to an unrelated site). Everything marked "unverified" comes only from search snippets. I did not find a published app directory. Meta says it is starting with a curated showcase and will share submission rules later.

**Platform facts (opened and verified)**
- Device Access Toolkit 1.0 launched at Connect on 2026-09-23/24 after a year in developer preview. It uses "Hey Meta" invocation, speech-to-text, camera capture, motion tracking, and Neural Band swipe. One integration works on both display and displayless glasses. Publishing is limited to selected partners.
- Web apps run on Meta Ray-Ban Display. They get location, device position and wrist motion. Text input (dictation, handwriting, keyboard) feeds one composer. WebMCP is in developer preview, so Meta AI can call functions the app exposes. Meta AI Connectors link a service to Meta AI via an API or MCP server.
- Discovery surfaces are the Explore app on the glasses and a catalog in the Meta AI app.

### Table 1 – Apps and features

| Name | Maker | What it does | Camera | Display | Speaker | Source |
|---|---|---|---|---|---|---|
| Simply Draw | Simply Draw | Time-lapse capture of drawing; step-by-step audio coaching (iOS) | Yes | No | Yes | https://developers.meta.com/blog/explore-whats-possible-with-wearables-device-access-toolkit/ |
| Planta | Planta | Identifies plants and gives care advice | Yes | No | Likely (inferred) | same |
| OOrion | OOrion | Finds objects and reads text for blind and low-vision users, with spatial audio | Yes | No | Yes | same |
| Aira | Aira | Live human visual interpreter sees the wearer's camera feed and guides by voice | Yes | No | Yes | same |
| MultiSet AI (prototype) | MultiSet | Streams camera frames to a visual positioning service for location tracking | Yes | No | No | same |
| Hide n'Seek (prototype) | DB Creations | Records gameplay with children | Yes | No | No | same |
| Luna / SmartSight (prototype) | SmartSight | Camera-based study coach that logs time and learning quality automatically | Yes | No | No | same |
| Navigation: cycling, transit departures, landmark-based walking directions | Meta, first-party | Voice request, then turn-by-turn directions or departures on the display | No | Yes | No | https://about.fb.com/news/2026/09/new-features-for-meta-ray-ban-display-navigation-hologram/ |
| Hologram for WhatsApp video calls | Meta | Photorealistic avatar of the caller's face, driven by voice only | Setup selfie only | Yes | Yes (call audio) | same |
| Calendar controls | Meta | See attendees, accept or decline invites, join meetings | No | Yes | No | same |
| Mirrored phone notifications | Meta | Phone notifications appear on the display, with per-app filters | No | Yes | No | same |
| Threads Community feeds | Meta | Follow live feeds and repost | No | Yes | No | same |
| Explore app | Meta | On-glasses store of web apps, one-tap add | No | Yes | No | same |
| Dolby Atmos video capture | Meta | Spatial-audio recording | Yes | No | No | same |
| Meta AI with visuals | Meta | Shows answers and step-by-step how-tos; swipe through steps | No (camera optional) | Yes | Optional | https://about.fb.com/news/2025/09/meta-ray-ban-display-ai-glasses-emg-wristband/ |
| Messaging and video calls | Meta | View and send WhatsApp, Messenger, Instagram and SMS with a pinch | No | Yes | Optional | same |
| Camera viewfinder and zoom | Meta | Live preview on the display | Yes | Yes | No | same |
| Pedestrian navigation | Meta | Turn-by-turn walking directions with a map (beta) | No | Yes | No | same |
| Live captions and translation, phone-call captions, neural handwriting, Instagram Reels, Spotify, Garmin and Strava (Vanguard) | Meta and partners | Captions and translation, writing messages with finger motions, and media and fitness integrations | No | Yes | Spotify and Reels: yes | Features from the Meta store and release-notes search snippets. Release-notes page opened but its text was not read: https://www.meta.com/help/ai-glasses/1809764829519902/ (unverified in detail) |
| Seeing AI | Microsoft | Describes the scene for blind users | Yes | No | Yes | Search snippet only (unverified) |

### Table 2 – Hackathon projects

| Project | Event and date | Placement | What it does | Camera | Source |
|---|---|---|---|---|---|
| Pocket Quest (Shika Duncan, @JoyReignVR) | Meta Connect Web Apps Creator Hackathon, Connect 2026 (Sep 2026). 90 minutes with Muse Code. | Winner (the Devpost page lists one winner) | Web app that turns your surroundings and mood into short quests, with XP and streaks | Unknown | Search snippets only (unverified). Devpost was blocked: https://devpost.com/software/pocket-quest |
| SmartSight | Reality Hack @ MIT 2026 (Apr 2026 article) | Meta Toolkit award and Gold Prize | AI study tool on Ray-Ban Meta | Yes (the Connect blog describes SmartSight's Luna as camera-based) | https://news.stonybrook.edu/university/stony-brook-student-showcases-ai-study-tool-at-mit-reality-hack/ (snippet only, unverified) |
| OurLife | Reality Hack @ MIT 2026 | Meta Toolkit award | Memory and caregiver support using glasses context | Yes (per snippet) | https://devpost.com/software/ourlife (unverified) |
| "Saunamaxxed" (team) | Junction 2026, Helsinki | Meta challenge winner and Junction Grand Prize, per team members' LinkedIn posts | Project not identified | Unknown | https://fi.linkedin.com/in/danielalmi (snippet only, unverified) |
| Aside | Junction 2026 | Close to first; did not win (self-reported) | Proactive agent with live diagrams, plain-language explanations, suggested answers and conversation recaps | Unknown | https://it.linkedin.com/in/francesco-nicol%C3%B2-a698882b9 (login wall, unverified) |
| Signer | Junction 2026 | Not placed; invited to Meta's Helsinki AI Forum | Sign-language recognition on Ray-Ban Display | Yes | https://fi.linkedin.com/in/iirisnuutinen (unverified) |
| Safy (team Da Vinci's Coding) | Junction 2026 | Entry; placement not stated | Fall detection from motion data, then voice check-in and alert to emergency contacts. It uses a camera image for context. | Yes (images) | https://dev.to/lorejob/4-developers-48-hours-and-a-pair-of-meta-ray-ban-display-building-safy-at-junction-2026-ai3 (opened) |
| Moda (team HOTGOD) | Junction 2026, Meta challenge | Entry, no prize | Context modes (work, cooking, meeting) that change how the assistant intervenes | Yes (vision) | https://dev.to/yhs00000/moda-teaching-ai-glasses-to-know-when-to-help-and-when-to-stay-quiet-4a9j (opened) |

The Junction challenge page reportedly lists 73 teams, but I could not open it.

### Ideas that work without a camera or speaker
- **Heads-up navigation**: cycling, transit departures and landmark-phrased turns. Meta says users "consistently" love it. It needs GPS from the phone and text on the display.
- **Live captions and translation of speech**: this is microphone plus text. Meta's own page claims it, but I could not read the details.
- **Calendar glance and mirrored notifications**: attendees, join and decline, and filtered phone notifications. Text only.
- **Handwriting or dictation reply to messages**: the glasses show the message and the user writes or speaks a reply.
- **Visual-style Meta AI answers as text steps**: step-by-step how-tos with swipe or ring advance. A text list covers most of it.
- **Meeting and context modes (Moda)**: the meeting-mode idea needs only the microphone. It stays silent during the meeting and saves decisions and action items afterwards. The work-mode and cooking-mode parts rely on vision.
- **Conversation assistant (Aside)**: suggested answers and recaps from the microphone stream. Its diagrams need a graphical display, so only the text parts carry over.
- **Safety and check-in (Safy)**: fall detection from the phone's or glasses' motion sensor, then a text and voice check-in. Drop the camera step and the voice reply, and use text prompts and emergency alerts through the phone.

## Risks / Unknowns
- Devpost, Junction, and LinkedIn pages were not readable. Pocket Quest's details and the Junction winning project are unverified.
- No public result list for Junction 2026 beyond team posts. The Saunamaxxed project is not identified.
- I found no other hackathons beyond Reality Hack MIT 2026 and the Connect web-apps hackathon.
- I did not read the v4/v5/v30 release-note text, so the list of first-party features is incomplete.
- No directory of live third-party display web apps was found. Explore contents are not publicly listed.
- Speaker and camera columns for partner apps are partly inferred.

Access date: 2026-11-24.

---

# Appendix B: Other brands (researcher report, verbatim)

## Findings

Most platforms have a small catalog or no public store. The best-supported ideas are captions, translation, a teleprompter, notes and proactive AI. All of these work from a microphone and a text display.

Some Mentra, Rokid and Halliday details come from sources I did not open, mainly search summaries (marked "unverified"). Spec facts not in the sources I opened come from my own background knowledge and are marked "not sourced".

**1. Platforms**

| Platform | Display? | Camera? | Store or SDK and size | Source |
|---|---|---|---|---|
| Mentra (MentraOS, Mentra Live) | Mentra Live: no display (not sourced). Runs on Even G1/G2 and Vuzix Z100 | Mentra Live: yes. Others: no | Miniapp Store plus a TypeScript Miniapp SDK (beta). The web store showed "More miniapps on the way", with no apps listed. The Play listing names 10 apps and has 10K+ downloads and a 3.7 rating from 27 reviews. Miniapps built with the new SDK can't be distributed yet. | https://apps.mentraglass.com ; https://play.google.com/store/apps/details?id=com.mentra.mentra ; https://buildforglasses.com/developer-tools/ |
| Brilliant Labs Halo | Yes | Yes (secondary source) | Open SDK and Flutter SDK, with Noa miniapps and no store gate. Halo launched 27 Oct 2026 at $399. App count not stated. Noa has a free tier, Plus at $9.99/mo and Pro at $39.99/mo. | https://buildforglasses.com/developer-tools/ |
| Snap Spectacles / Specs | Yes (AR, full colour) | Yes | Lens Studio (free) and Lens Explorer, which has a "Popular" category. Snap says "hundreds of developers from 30 countries". Specs pre-order is $2,195. | https://newsroom.snap.com/introducing-snap-os-2.0 ; buildforglasses (above) |
| Google Android XR (Warby Parker, Gentle Monster, Samsung) | Audio glasses: no display. Display glasses are not yet shipping. | Yes | SDK is Developer Preview 3, with a private program and no confirmed public distribution. Audio-glasses preorders opened 12 Nov 2026. | buildforglasses (above) ; https://blog.google/innovation-and-ai/technology/xr-ar/google-intelligent-eyewear-collections-pre-order/ (search snippet, unverified) |
| Xreal Aura | Yes (wired) | Not stated | Google Play, "150+ XR apps" per a Google blog snippet (unverified). Starts at $1,099. | https://blog.google/products-and-platforms/platforms/android/xreal-aura/ (unverified) |
| Rokid Glasses | Yes | Yes | Agent Store with 500+ agents and about 35,000 registered developers. AIUI Studio is a no-code builder, launched at IFA 2026. Phone and glasses SDKs. | https://www.androidcentral.com/gaming/virtual-reality/rokid-wants-anyone-to-build-ai-agents-for-its-smart-glasses |
| RayNeo X3 Pro | Yes | Yes | No consumer store. Uses sideloading and a brokered submission. Mercury SDK and Unity ARDK. Priced at $1,013 on sale. | https://buildforglasses.com/developer-tools/ ; https://www.rayneo.com/products/x3-pro-ai-display-glasses |
| Vuzix Z100 | Yes (monochrome green) | No (not sourced) | Ultralite SDK and phone apps. There is no central Z100 store. Vuzix said it is now OEM-only (12 Nov 2026 call, per Hinty). | https://www.hinty.eu/blog/vuzix-z100-apps |
| Halliday | Yes | Not stated | SDK "coming", with no date (Reddit AMA snippet, unverified). | https://support.hallidayglobal.com/hc/en-us/articles/54260936129689 (blocked by Cloudflare; snippet only) |
| Alibaba Quark | Not stated | Not stated | No developer program found. It integrates Alipay, Taobao, translation and meeting notes. It launched in China at 1,899 yuan. | https://www.engadget.com/wearables/alibaba-launches-its-own-ai-glasses-150000678.html (unverified) |
| Xiaomi AI Glasses | No (not sourced) | Yes | 14 third-party apps (a 2025 report). Mainland China only. | https://www.gizmochina.com/2025/06/26/xiaomi-launches-its-first-ai-glasses-with-2k-video-recording-voice-assistant-and-a-1999-yuan-price-tag/ (unverified) |
| INMO, Solos AirGo, Echo Frames | Not researched | Not researched | Not found. | none |

**2. Notable apps**

Sources I opened:
- Mentra Play listing (M)
- Rokid app-download page (R)
- Snap OS 2.0 post (S)
- Hinty Vuzix page (H)
- RayNeo product page (RN)

The Mentra and Rokid pages don't state prices. The Hinty page lists Vuzix Connect as free.

| App | Platform | Maker | What it does | Camera? | Price | Source |
|---|---|---|---|---|---|---|
| Merge | Mentra | Mentra | Proactive AI | no | not stated | M |
| Live Captions | Mentra | Mentra | Real-life subtitles for deaf and hard-of-hearing users | no | not stated | M |
| Notes | Mentra | Mentra | Proactive note-taker | no | not stated | M |
| Live Translation | Mentra | Mentra | Translates what others say | no | not stated | M |
| Teleprompter | Mentra | Mentra | Shows your script | no | not stated | M |
| LinkLingo | Mentra | Mentra | Language learning | no | not stated | M |
| MemCards | Mentra | Mentra | Flash cards on the display | no | not stated | M |
| Calendar Reminders | Mentra | Mentra | Pings before your next meeting | no | not stated | M |
| Dash | Mentra | Mentra | Running and cycling stats on the display | no | not stated | M |
| Streamer | Mentra | Mentra | Livestreams your view | yes | not stated | M |
| Mentra Call | Mentra Live | Mentra | Video calls | yes | not stated | M |
| Live Subtitles | Rokid | Rokid | Subtitles | not stated | not stated | R |
| Live Translation | Rokid | Rokid | Translation, with optional audio | no | not stated | R |
| Teleprompter | Rokid | Rokid | Script display | no | not stated | R |
| Navigation | Rokid | Rokid | Directions | no | not stated | R |
| AI Assistant | Rokid | Rokid | Voice assistant | no | not stated | R |
| Agent Store | Rokid | Rokid and third parties | 500+ agents (androidcentral) | varies | not stated | R |
| Teleprompter (smart scroll that follows speech) | Rokid | Rokid | Scrolls at your speaking pace | no | not stated | https://global.rokid.com/blogs/academy-glasses (unverified) |
| SightCraft | Spectacles | Enklu | Named a "fan favorite" | yes | not stated | S |
| NavigatAR | Spectacles | Utopia Labs | AR navigation | yes | not stated | S |
| Pool Assist | Spectacles | Studio ANRK | Pool aiming aid | yes | not stated | S |
| Finger Paint, Chess, Imagine Together | Spectacles | Snap | Creative and games | yes | not stated | S |
| Synth Riders | Spectacles | Kluge Interactive (not in the page) | Rhythm game, announced as coming | yes | not stated | S |
| Vuzix Connect | Z100 | Vuzix | Notifications and directions | no | free | H |
| Real-time translation, teleprompter, AI recording, to-do, GlassPay | RayNeo X3 Pro | RayNeo | Built-in tools | mixed | not stated | https://play.google.com/store/apps/details?id=com.rayneo.mercury (unverified) |
| Cheatsheet | Halliday | Halliday | Preloaded notes with scroll speed and timer | no | not stated | https://www.hallidayglobal.com/cheatsheet (unverified) |
| Proactive AI Agent, Translation (40+ languages) | Halliday | Halliday | Listens and suggests | no | not stated | Halliday support URL above (unverified) |
| Noa assistant | Halo | Brilliant Labs | Real-time chat and note-taking | no | free tier, then $9.99 or $39.99 per month | https://gamesbeat.com/brilliant-labs-is-betting-on-gamification-to-bring-smart-glasses-to-the-masses/ (unverified) |
| Guitar tuner, pixel-art character game | Halo | community and Brilliant | User-built miniapps | tuner: no | not stated | GamesBeat URL above (unverified) |
| Quark: Alipay, Taobao price recognition, translation, meeting notes | Quark | Alibaba | Commerce and translation | price recognition: yes | not stated | Engadget URL above (unverified) |

**3. Ideas that work without a camera or speaker**

- **Live captions and subtitles for the deaf and hard of hearing.** Proven by Mentra and Rokid, and a clear accessibility case.
- **Live translation shown as text.** Proven on Mentra, Rokid, Halliday, RayNeo and Xiaomi. It is the most common feature across platforms. Rokid offers optional audio, which G2 can't use.
- **Speech-paced teleprompter.** Rokid scrolls with your speaking pace. Mentra and Halliday (Cheatsheet) also have one.
- **Proactive AI and meeting notes.** Mentra Merge and Notes, Halliday's Proactive Agent, and Quark's meeting notes. The glasses listen and surface suggestions.
- **Display flash cards and language learning.** Mentra MemCards and LinkLingo.
- **Heads-up stats and reminders.** Mentra Dash for running and cycling, and Mentra Calendar Reminders. Notification mirroring is also on Vuzix Connect.
- **Turn-by-turn text directions.** Rokid, Vuzix Connect and RayNeo all offer navigation.
- **Describe-an-app, no-code builders.** Rokid AIUI Studio and Halo's natural-language miniapps. This is a distribution idea rather than a user feature.

## Risks / Unknowns

- The Mentra web store lists zero apps. The "Only 6 apps" review is about G2, and the store count is not verifiable.
- I found no usage or popularity rankings for any platform. "Most used" is not established.
- Many rows rest on search summaries, and I couldn't open Halliday's support page (Cloudflare block).
- I did not research INMO, Solos, Echo Frames, Android XR display-glasses apps or Xreal's app list beyond snippets.
- buildforglasses.com is an independent aggregator; I haven't confirmed its claims against primary sources.
- I did not verify the Z100's lack of a camera or Quark's display and camera specs.

---

# Appendix C: Hackathon winners (researcher report, verbatim)

## Findings

**Coverage caveats.**
- Devpost blocked my browser (Cloudflare), so I opened no Devpost project pages.
- Rows marked **unverified** come from search snippets only.
- Rows marked **opened** come from pages I opened.
- "Camera?" is my inference from the project description.

**1. Projects**

| # | Project | Event, organizer, date | Placement | What it does | Hardware | Camera? | Source (status) |
|---|---|---|---|---|---|---|---|
|1|Augmented Chords|MentraOS 1.0 Launch Hackathon, Mentra, 1–2 Mar 2025|1st|Sheet music and chords on the display, hands-free for musicians|Even G1 (per the creator's write-up)|No|mentraglass.com/blogs/blog/mentraos-1-0-launch-hackathon-smart-glasses-hackathon-march-2-2025 (opened). Also mentraglass.com/blogs/blog/augmentedchords-goes-1-on-hacker-news-sheet-music-app-build-on-mentraos (opened)|
|2|FilippeOS|Same|2nd|Shows the glasses' camera viewfinder; hand gestures zoom and rotate|Mentra-supported glasses|Yes|Same (opened)|
|3|Ulrich's Proactive Debater|Same|3rd|Hears a disagreeable claim and fills the display with counterpoints in under 500 ms|Mentra-supported glasses|No (mic)|Same (opened)|
|4|LOCK IN (Sean C.)|Same|Runner-up|Details not given|Mentra-supported glasses|Unknown|Same (opened)|
|5|Sauron|Mentra Live Hackathon, Y Combinator, 12–13 Jul 2025|1st|Face recognition that shows professional insights on people nearby|Mentra Live|Yes|linkedin.com/posts/ayushsharma314_ycombinator-mentralive-arglasses-activity-7350913303293931520-8YQg (unverified)|
|6|AI language tutor (Kevin L.'s team)|Mentra hackathon at YC, 2025|3rd (his claim)|AI language tutor on glasses|Mentra|Unknown|linkedin.com/videos/kevinlinxc_technology-smartglasses-engineering-activity-7358151111553245184-WGjI (unverified)|
|7|Restaurant-staff tool (the "Verity / Floor Sense" page matches this description, but the winner link is unconfirmed)|Even Realities G2 challenge at LA Hacks 2026|1st (Even's claim)|Tasks, table needs and timing for servers, hands-free|Even G2|No|cn.linkedin.com/company/even-realities and devpost.com/software/verity-your-personal-restaurant-helper (unverified)|
|8|Fitness-choreography coach (solo developer)|Same|2nd|Choreography coaching|Even G2|No|Same LinkedIn page (unverified)|
|9|AI agents that search, compare prices and summarize reviews|Same|3rd|Agent research assistant|Even G2|No|Same LinkedIn page (unverified)|
|10|Focal|Same|Listed as a winner|AI-agent app for G2|Even G2|No|devpost.com/software/focal-pi2qfe (unverified)|
|11|SmartSight|MIT Reality Hack, 22–26 Jan 2026|Gold (Best in Hack) and Meta Wearables Toolkit prize|AI study tool|Ray-Ban Meta|Yes|realityhackatmit.com/2026-tracks-prizes (opened). Ray-Ban Meta detail from stonybrook.edu snippet (unverified)|
|12|OurLife|Same|Meta Wearables Toolkit prize ("hands-free everyday use case")|Details not found|Meta glasses (inferred)|Unknown|Same prizes page (opened)|
|13|FarmHand|Same|Silver (Best in Hack)|3D crop-health overlays on the field|RayNeo X3 Pro|Yes (spatial)|rayneo.com/blogs/news/rayneo-at-mit-reality-hack-2026-winning-big-with-the-elite-hacker-community (opened)|
|14|Forget Me Not|Same|Best AR Utility; 2nd in Health & Wellness|Memory-backed assistant that recognizes people, tasks and objects|RayNeo X3 Pro|Yes|Same RayNeo page (opened)|
|15|Lucid Weave|Same|Bronze; Best Hardware Hack|Gesture-sculpted music and light performance|Spectacles (per the Snap showcase)|Hand tracking|Prizes page and Snap showcase (opened)|
|16|Noodle|Same|Founders Lab winner; Best Spatial AI (Snap)|Sketch-to-3D collaborative spatial interface|Spectacles|Yes|Same (opened)|
|17|CareNest|Same|Best Use of Snap Cloud|AR bottle-safety timer for new parents|Spectacles|Yes|Same (opened)|
|18|SenSee|Same|Best Hardware Integration|LiDAR vest plus glasses for visually impaired users|Spectacles|Yes|Same (opened)|
|19|Attune|Same|1st, Health & Wellness|Details not found|Unknown|Unknown|Prizes page (opened)|
|20|Love, Hate and Robot|Same|Winner, Android XR + Gemini Live prize|Details not found|Android XR|Unknown|Prizes page (opened)|
|21|CurioCity|Reality Hack at AWE, Snap, 9–15 Jun 2026|1st|Captures objects to make AI learning cards|Spectacles|Yes|developers.snap.com/spectacles/spectacles-community/hackathon-showcase (opened)|
|22|Zappatory Labs|Same|2nd|Gemini tutor guides breadboard circuit building|Spectacles|Yes|Same (opened)|
|23|Atomic Tales|Same|3rd|Chemistry learning game|Spectacles|Yes|Same (opened)|
|24|HYROX Pulse|3EALITY & Spectacles Hackathon, 12–13 Dec 2025|1st|Digitizes a fitness-race arena|Spectacles|Probably|Same (opened)|
|25|AR hospital alarm|Same|2nd|Sends alarms to the nearest caregiver with the patient's vitals|Spectacles|Unknown|Same (opened)|
|26|Postmark|Same|3rd|Spatial voice and photo postcards|Spectacles|Yes|Same (opened)|
|27|Proximity Pulse|Snap showcase; event not captured|1st, Spectacles track|CPR training with real-time feedback|Spectacles|Probably|Same (opened)|
|28|SignBridge|Snap showcase; event not captured|3rd, Snap AR track|Spoken conversation turned into sign language|Spectacles plus phone|No (mic)|Same (opened)|
|29|SoftEyes|Snap showcase; event not captured|Spectacles track winner|Social-cue coaching during conversation|Spectacles|Probably|Same (opened)|
|30|RecallAR|Snap showcase; event not captured|Overall 3rd|Recognizes loved ones for people with memory loss|Spectacles|Yes|Same (opened)|
|31|SpeakEasy AR|Snap showcase; event not captured|Main-track honorable mention|Public-speaking-anxiety assistant|Spectacles|Unknown|Same (opened)|
|32|MEMO|NVIDIA Spark Hackathon Seattle, 2026|Winner|Local-first assistant that remembers object locations|RayNeo X3 Pro|Yes|github.com/NadChern/nvidia_hack_seattle (unverified)|
|33|MemoLens (2024, out of range)|DubHacks '24|1st|Alzheimer's assistant|Vuzix M400|Yes|linkedin.com/posts/vuzix_cs-majors-win-hackathon-with-ai-powered-app-activity-7257846120804941824-yjA1 (unverified)|

**Earlier Even Realities results (repeat-winner risk):**
- LA Hacks 2026 is rows 7–10. The challenge page lists the judging criteria as "Made for G2", originality, UX and technical execution (evenrealities-lahacks.vercel.app, opened).
- That page says teleprompters, translators and note-takers "won't stand out". It suggests entertainment, music, travel, health, education and lifestyle instead.
- Mentra's 1st-place Augmented Chords ran on G1 (row 1).
- Booth Brief (recruiter-conversation prep, G2) won a Devin sponsor prize at LA Hacks. This is unverified, from a snippet.
- The Even Hub "Heads Up" hackathon (luma.com/inbw26dh) has a build window of 23–29 Nov 2026 and a demo day on 3 Dec 2026. No winners yet (unverified, snippet).

**2. Recurring themes** (counts are out of the 33 rows above and overlap)
- Memory, cognitive or accessibility companions: 8 (rows 11, 14, 18, 28, 29, 30, 31, 32).
- Education and tutoring: 6 (rows 11, 14, 21, 22, 23, plus the language tutor in row 6).
- Health, rehab or care workflows: 5 (rows 17, 25, 27, 30, 33).
- Hands-free work or service aids: 3 (rows 7, 12, 25).
- Music: 3 (rows 1, 15, plus Even's own music category).
- Live-conversation AI that shows text: 4 (rows 3, 9, 28, 29).
- Fitness and coaching: 3 (rows 8, 24, 27).
- Social or face recognition: 2 (rows 5, 29). Both need a camera and carry privacy risk.

**3. No camera and no speaker: rebuildable on G2**
- **Proactive Debater (row 3).** Listens and shows counterpoints in under 500 ms. Mentra praised the speed.
- **Augmented Chords (row 1).** Sheet music and chords on the display. It won 1st at Mentra and went #1 on Hacker News. It was built on G1, so a G2 version may be a copy.
- **Restaurant-staff tool (row 7).** Task and table prompts. It won 1st at the Even event, so building it again is a copy risk.
- **Fitness-choreography coach (row 8).** Cues shown on the display. No reason from the source.
- **Agent research and price-comparison assistant (row 9).** Voice query, text answer.
- **SignBridge variant (row 28).** Speech transcribed to text for deaf users. The original shows signing visuals, so it would need a text-only rewrite.
- **Social-cue coach (row 29).** Needs a camera. A mic-only version could be built from tone and speech alone. This is my inference.
- **Language tutor (row 6).** Mic in, text out. A third-place claim only (unverified).

The sources rarely say why judges liked a project. The speed note on row 3 is the only explicit reason.

**4. Not found or not verified**
- Devpost galleries for WhatsAI (the gallery was unpublished in the snippet), Meta Connect web apps, LA Hacks, HackMIT, TreeHacks, Cal Hacks and Junction. I got only the Snap showcase's partial listings for Cal Hacks and Junction. For Junction, one "3rd place" entry was in the Snap showcase listing (Hack The Junction, an inventory-shortage prediction tool). I did not identify its project name or confirm that it was a glasses project.
- Meta Ray-Ban Display "Build the Invisible" Mumbai (3rd place, "Silent Beacon") and Meta Connect winner "Muse Code" (JoyReign). Both are snippet-only, with unclear dates. Treat them as unverified.
- Rokid contests: the Chinese-language results (FlowWalk, Spatial Joy) and the Osaka tour (Haolun Ding, Shogi app) are snippet-only. I did not open them.
- Brilliant Labs: Frame and Halo hackathons show no published winners. The Frame hackathon found was August 2024.
- Halliday, Xreal, Vuzix (2025–26), lablab.ai, DoraHacks and ETHGlobal: nothing found.
- Mentra 2026 hackathons: I found no 2026 results.
- Even Realities G1 contests: no results found.
- The Mentra row 6 source says it was a Mentra hackathon at YC, but not which one.
