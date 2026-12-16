<div align="center">
  <img src="https://raw.githubusercontent.com/tw93/Pake/52b662606332cbbe53760d4e5a5cec2f87769190/assets/logo.png" width="138" />
  <h1>Pake</h1>
  <p><b>Alakíts bármely weboldalt könnyű asztali alkalmazássá egyetlen paranccsal. Támogatja a macOS, Windows és Linux rendszereket. Ingyenes, nyílt forráskódú CLI, asztali alkalmazással kiegészítve.</b></p>
  <p><a href="README.md">English</a> · <a href="README_CN.md">中文</a> · <a href="README_TW.md">繁體</a> · <a href="README_JA.md">日本語</a> · <a href="README_KR.md">한국어</a> · <a href="README_DE.md">Deutsch</a> · <a href="README_FR.md">Français</a> · Magyar</p>
  <a href="https://x.com/HiTw93" target="_blank"><img alt="twitter" src="https://img.shields.io/badge/follow-Tw93-red?style=flat-square&logo=x"></a>
  <a href="https://t.me/+9f9gf4ZrFSQ2OWVl" target="_blank"><img alt="telegram" src="https://img.shields.io/badge/chat-telegram-blueviolet?style=flat-square&logo=Telegram"></a>
  <a href="https://github.com/tw93/Pake/releases" target="_blank"><img alt="GitHub downloads" src="https://img.shields.io/github/downloads/tw93/Pake/total.svg?style=flat-square"></a>
  <a href="https://github.com/tw93/Pake/commits" target="_blank"><img alt="GitHub commit" src="https://img.shields.io/github/commit-activity/m/tw93/Pake?style=flat-square"></a>
  <a href="https://github.com/tw93/Pake/issues?q=is%3Aissue+is%3Aclosed" target="_blank"><img alt="GitHub closed issues" src="https://img.shields.io/github/issues-closed/tw93/Pake.svg?style=flat-square"></a>
</div>

> Ez a repó az ingyenes, nyílt forráskódú Pake CLI, és a `pnpm install -g pake-cli` parancs csak a CLI-t telepíti. A [Pake asztali alkalmazás](https://pake.run/) több funkciót kínál, könnyebben használható, és külön tölthető le.

## Funkciók

- **Könnyű**: A telepítők jellemzően 10 MB alatt maradnak, közel 20-szor kisebbek az Electron csomagoknál, így könnyebb alternatívát jelentenek a Nativefier és más Electron burkolók helyett
- **Gyors**: Rust Tauri alapokon, a rendszer WebView-ját használja beépített Chromium helyett, így egyik alkalmazás sem hordoz saját böngészőmotort
- **Egyszerű használat**: Egyparancsos csomagolás CLI-n keresztül vagy online buildeléssel, bonyolult konfiguráció nélkül
- **Funkciógazdag**: Támogatja a billentyűparancsokat, az immerzív ablakokat, a fogd és vidd műveletet, a stílus testreszabását és a hirdetések eltávolítását

## Első lépések

- **Kezdőknek**: Készíts alkalmazásokat parancssor nélkül a [Pake asztali alkalmazásban](https://pake.run/), tölts le kész [népszerű csomagokat](#népszerű-csomagok), vagy használd az [online buildelést](docs/github-actions-usage.md) környezeti beállítás nélkül
- **Fejlesztőknek**: Telepítsd a [CLI eszközt](docs/cli-usage.md), hogy egyetlen paranccsal csomagolhass bármely weboldalt, testreszabható ikonokkal, ablakbeállításokkal és egyebekkel
- **Haladó felhasználóknak**: Klónozd a projektet helyben [saját fejlesztéshez](#fejlesztés), vagy nézd meg a [haladó használatot](docs/advanced-usage.md) a stílus testreszabásához és a funkciók bővítéséhez
- **Hibaelhárítás**: Nézd meg a [GYIK-ot](docs/faq.md) a gyakori problémákért és megoldásokért

## Népszerű csomagok

<table>
    <tr>
        <td>WeRead
            <a href="https://github.com/tw93/Pake/releases/latest/download/WeRead.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/WeRead_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/WeRead_x86_64.deb">Linux</a>
        </td>
        <td>X
            <a href="https://github.com/tw93/Pake/releases/latest/download/Twitter.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Twitter_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Twitter_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/WeRead.jpg width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Twitter.jpg width=600/></td>
    </tr>
    <tr>
        <td>Grok
            <a href="https://github.com/tw93/Pake/releases/latest/download/Grok.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Grok_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Grok_x86_64.deb">Linux</a>
        </td>
        <td>DeepSeek
            <a href="https://github.com/tw93/Pake/releases/latest/download/DeepSeek.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/DeepSeek_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/DeepSeek_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Grok.png width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/DeepSeek.png width=600/></td>
    </tr>
    <tr>
        <td>ChatGPT
            <a href="https://github.com/tw93/Pake/releases/latest/download/ChatGPT.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/ChatGPT_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/ChatGPT_x86_64.deb">Linux</a>
        </td>
        <td>Gemini
            <a href="https://github.com/tw93/Pake/releases/latest/download/Gemini.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Gemini_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Gemini_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/ChatGPT.png width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Gemini.png width=600/></td>
    </tr>
    <tr>
      <td>YouTube Music
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTubeMusic.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTubeMusic_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTubeMusic_x86_64.deb">Linux</a>
      </td>
      <td>YouTube
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTube.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTube_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/YouTube_x86_64.deb">Linux</a>
      </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/YouTubeMusic.png width=600 /></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/YouTube.jpg width=600 /></td>
    </tr>
    <tr>
        <td>LiZhi
            <a href="https://github.com/tw93/Pake/releases/latest/download/LiZhi.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/LiZhi_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/LiZhi_x86_64.deb">Linux</a>
        </td>
        <td>ProgramMusic
            <a href="https://github.com/tw93/Pake/releases/latest/download/ProgramMusic.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/ProgramMusic_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/ProgramMusic_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/LiZhi.jpg width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/ProgramMusic.jpg width=600/></td>
    </tr>
    <tr>
        <td>Excalidraw
            <a href="https://github.com/tw93/Pake/releases/latest/download/Excalidraw.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Excalidraw_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Excalidraw_x86_64.deb">Linux</a>
        </td>
        <td>XiaoHongShu
            <a href="https://github.com/tw93/Pake/releases/latest/download/XiaoHongShu.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/XiaoHongShu_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/XiaoHongShu_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Excalidraw.png width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/XiaoHongShu.png width=600/></td>
    </tr>
    <tr>
        <td>Notion
            <a href="https://github.com/tw93/Pake/releases/latest/download/Notion.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Notion_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Notion_x86_64.deb">Linux</a>
        </td>
        <td>Flomo
            <a href="https://github.com/tw93/Pake/releases/latest/download/Flomo.dmg">Mac</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Flomo_x64.msi">Windows</a>
            <a href="https://github.com/tw93/Pake/releases/latest/download/Flomo_x86_64.deb">Linux</a>
        </td>
    </tr>
    <tr>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Notion.png width=600/></td>
        <td><img src=https://raw.githubusercontent.com/tw93/static/main/pake/Flomo.png width=600/></td>
    </tr>
</table>

További alkalmazások a [Releases](https://github.com/tw93/Pake/releases) oldalon találhatók.

<details>
<summary><b>Billentyűparancsok</b></summary>

<br/>

| Mac                                                       | Windows/Linux                                       | Funkció                             |
| --------------------------------------------------------- | --------------------------------------------------- | ----------------------------------- |
| <kbd>⌘</kbd> + <kbd>[</kbd>                               | <kbd>Ctrl</kbd> + <kbd>[</kbd>                      | Vissza az előző oldalra         |
| <kbd>⌘</kbd> + <kbd>]</kbd>                               | <kbd>Ctrl</kbd> + <kbd>]</kbd>                      | Tovább a következő oldalra                 |
| <kbd>⌘</kbd> + <kbd>↑</kbd>                               | <kbd>Ctrl</kbd> + <kbd>↑</kbd>                      | Automatikus görgetés az oldal tetejére          |
| <kbd>⌘</kbd> + <kbd>↓</kbd>                               | <kbd>Ctrl</kbd> + <kbd>↓</kbd>                      | Automatikus görgetés az oldal aljára       |
| <kbd>⌘</kbd> + <kbd>R</kbd>                               | <kbd>Ctrl</kbd> + <kbd>R</kbd>                      | Oldal frissítése                        |
| <kbd>⌘</kbd> + <kbd>W</kbd>                               | <kbd>Ctrl</kbd> + <kbd>W</kbd>                      | Ablak elrejtése, nem kilépés               |
| <kbd>⌘</kbd> + <kbd>-</kbd>                               | <kbd>Ctrl</kbd> + <kbd>-</kbd>                      | Kicsinyítés                            |
| <kbd>⌘</kbd> + <kbd>=</kbd>                               | <kbd>Ctrl</kbd> + <kbd>=</kbd>                      | Nagyítás                             |
| <kbd>⌘</kbd> + <kbd>0</kbd>                               | <kbd>Ctrl</kbd> + <kbd>0</kbd>                      | Nagyítás visszaállítása                          |
| <kbd>⌘</kbd> + <kbd>L</kbd>                               | <kbd>Ctrl</kbd> + <kbd>L</kbd>                      | Aktuális oldal URL-jének másolása               |
| <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>⌥</kbd> + <kbd>V</kbd> | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>V</kbd>   | Beillesztés a stílus illesztésével               |
| <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>H</kbd>                | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd>   | Ugrás a kezdőlapra                     |
| <kbd>⌘</kbd> + <kbd>⌥</kbd> + <kbd>I</kbd>                | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>I</kbd>   | Fejlesztői eszközök kapcsolása (csak hibakereséskor) |
| <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>⌫</kbd>                | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Del</kbd> | Gyorsítótár törlése és újraindítás             |
| <kbd>⌃</kbd> + <kbd>⌘</kbd> + <kbd>F</kbd>                | <kbd>F11</kbd>                                      | Natív ablak teljes képernyőjének kapcsolása     |

Kattints duplán a címsorra a teljes képernyő kapcsolásához. Windows és Linux alatt a `--hide-window-decorations` keret nélküli ablakot ad, felül húzható területtel. Macen ujjmozdulattal léphetsz vissza vagy előre, a címsor húzásával mozgathatod az ablakot, a menüsorban pedig navigációs, nagyítási és ablakvezérlők találhatók.

</details>

## Csomagolás parancssorból

![Pake](https://raw.githubusercontent.com/tw93/static/main/pake/pake1.gif)

```bash
# Pake CLI telepítése
pnpm install -g pake-cli

# Alaphasználat, a weboldal ikonját automatikusan lekéri
pake https://github.com --name GitHub

# Haladó használat, egyéni beállításokkal
pake https://weekly.tw93.fun --name Weekly --icon https://cdn.tw93.fun/pake/weekly.icns --width 1200 --height 800 --hide-title-bar
```

Az első build beállítja a környezetet, és eltart egy ideig, a későbbiek már gyorsak. Minden beállításhoz nézd meg a [CLI használati útmutatót](docs/cli-usage.md), vagy próbáld ki a [GitHub Actions online buildelést](docs/github-actions-usage.md), ha inkább kihagynád a parancssort.

Szkriptből vagy AI-ügynökből használnád a Pake-et? Add meg a `--json` kapcsolót a géppel olvasható eredményekhez, írd le az alkalmazásokat deklaratívan a `--config app.json` segítségével ([séma](schema/pake.schema.json)), és csomagold a helyi build kimenetét közvetlenül a `pake ./dist --name MyTool` paranccsal. A teljes ügynök-szerződéshez nézd meg az [llms.txt](llms.txt) fájlt. A hivatalos skill így telepíthető:

```text
# Claude Code
/plugin marketplace add tw93/Pake
/plugin install pake@pake

# Codex
codex plugin marketplace add tw93/Pake
codex plugin add pake@pake
```

Másold be ezt az AI-ügynöködnek a kezdéshez:

```text
Használd a Pake-et (npm i -g pake-cli) weboldalak asztali alkalmazássá csomagolására. Először olvasd el a https://unpkg.com/pake-cli@latest/llms.txt fájlt; a pake parancsot mindig --json kapcsolóval futtasd, és a stdout kimenetet egyetlen JSON objektumként értelmezd. Csomagold a <url-vagy-helyi-dist> tartalmat <AppName> nevű alkalmazássá.
```

## Fejlesztés

Rust `>=1.85` és Node `>=22.12` szükséges, a beállításhoz nézd meg a [Tauri dokumentációt](https://v2.tauri.app/start/prerequisites/). Ha új vagy ebben az eszközláncban, a CLI a könnyebb út.

```bash
# Függőségek telepítése
pnpm i

# Helyi fejlesztés, jobb kattintással nyithatók meg a hibakereső eszközök
pnpm run dev

# Alkalmazás buildelése
pnpm run build
```

A stílus testreszabásához, a funkciók bővítéséhez, a konténerkommunikációhoz és más haladó funkciókhoz nézd meg a [haladó használat dokumentációját](docs/advanced-usage.md).

## Közreműködők

A Pake nem jöhetett volna létre ezeknek a nagyszerű közreműködőknek a munkája nélkül.

<a href="https://github.com/tw93/Pake/graphs/contributors">
  <img src="./CONTRIBUTORS.svg?v=2" alt="Contributors" width="1000" />
</a>

## Támogatás

- A [Pake asztali alkalmazás](https://pake.run/) megvásárlása a legközvetlenebb módja a Pake fejlesztésének támogatására
- Ha a Pake segített neked, adj neki egy csillagot, [oszd meg](https://x.com/intent/tweet?url=https://github.com/tw93/Pake&text=Pake%20-%20Turn%20any%20webpage%20into%20a%20desktop%20app%20with%20one%20command.%20Nearly%2020x%20smaller%20than%20Electron%20packages,%20supports%20macOS%20Windows%20Linux), vagy nyiss issue-t vagy PR-t, akár olyan oldalakról is, amelyekből jó asztali alkalmazás készülhetne
- Két macskám van, TangYuan és Coke, és ha a Pake egy kicsit könnyebbé teszi az életed, nyugodtan lepd meg őket <a href="https://cats.tw93.fun?name=Pake" target="_blank">konzervvel</a>

Ezek a kedves emberek már megtették

<a href="https://cats.tw93.fun?name=Pake"><img src="https://raw.githubusercontent.com/tw93/sponsors/main/assets/sponsors.svg" width="1000" loading="lazy" /></a>

## Licenc

A Pake nyílt forráskódú, GPL-3.0 licenc alatt, lásd a [LICENSE](./LICENSE) és a [Pake Output Exception](./LICENSE-EXCEPTION) fájlokat; a Pake-kel készített alkalmazások teljes mértékben a tieid, használhatod és terjesztheted őket. Ha a Pake-et saját termékké forkold, a félreértések elkerülése érdekében adj neki más nevet, és tüntesd fel a Pake-et forrásként. A Pake CLI hosszú távon is nyílt forráskódú marad.
