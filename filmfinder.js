// 1. SETTINGS
const CSV_FILE = "film_database.csv";

const PICTURE_BASE = "https://thebigfilmdatabase.merinorus.com/pictures/";

// Weather / photo requests must finish within this many milliseconds
const LOAD_LIMIT_MS = 4500;

// ADD MORE FILM PICTURES INSTRUCTION
// 1. Put your pictures in the "images" folder (next to index.html).
// 2. Name each file like the film's url name, e.g.  kodak-portra-400-new.jpg
//    (the url name is the text after "film=" in the address bar of a film page).
//    A file named exactly like the film also works:  Kodak Portra 400 new.jpg
// 3. Nothing else to do: the site looks in the folder automatically and uses the
//    database picture when your file does not exist.
const LOCAL_IMAGE_FOLDER = "Images/";
const LOCAL_IMAGE_EXTENSIONS = [".jpg"];

// Common film speeds (ISO). Used to read the speed from a film name like "Portra 400".
const ISO_VALUES = [25, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1600, 3200];

// 2. LIGHT / DARK MODE (both pages)
const themeButton = document.getElementById("theme-button");

function applyTheme(theme) {
    if (theme === "light") {
        document.body.classList.add("light");
        themeButton.textContent = "Dark mode";
    } else {
        document.body.classList.remove("light");
        themeButton.textContent = "Light mode";
    }
}

// Event: click the theme button
themeButton.addEventListener("click", () => {
    const newTheme = document.body.classList.contains("light") ? "dark" : "light";
    localStorage.setItem("theme", newTheme);
    applyTheme(newTheme);
});

applyTheme(localStorage.getItem("theme") || "dark");

// 3. SHARED HELPERS

// ----- 3a. Network -----

// Go to another page (a function, so it is easy to test)
function goTo(url) {
    window.location.href = url;
}

// fetch() that gives up after some milliseconds (keeps loading under 5 seconds)
async function fetchWithTimeout(url, milliseconds) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), milliseconds);
    try {
        return await fetch(url, { signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

// Request JSON from any API (weather, photos)
async function fetchJson(url) {
    const response = await fetchWithTimeout(url, 3000);
    if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
    }
    return await response.json();
}

// ----- Local film database (film_database.csv) -----

// Small CSV reader: handles ; separators, "quoted ; fields" and "" inside quotes
function parseCsv(text, delimiter) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    if (text.charCodeAt(0) === 0xFEFF) {
        text = text.slice(1);       // remove the BOM
    }

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
            if (char === '"' && text[i + 1] === '"') {
                field += '"';
                i++;
            } else if (char === '"') {
                inQuotes = false;
            } else {
                field += char;
            }
        } else if (char === '"') {
            inQuotes = true;
        } else if (char === delimiter) {
            row.push(field);
            field = "";
        } else if (char === "\n" || char === "\r") {
            if (char === "\r" && text[i + 1] === "\n") {
                i++;
            }
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
        } else {
            field += char;
        }
    }
    if (field !== "" || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

// lower case, no accents: "Fujifilm Velvia" == "fujifilm velvia"
function simplify(text) {
    return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function makeSlug(name) {
    return simplify(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "film";
}

let filmTablePromise = null;

// Load and read the CSV once; every later call reuses the result
function loadFilmTable() {
    if (filmTablePromise === null) {
        filmTablePromise = fetch(CSV_FILE)
            .then((response) => {
                if (!response.ok) {
                    throw new Error(`cannot load ${CSV_FILE} (status ${response.status})`);
                }
                return response.text();
            })
            .then((text) => {
                const rows = parseCsv(text, ";");
                rows.shift();                      // header line
                const usedSlugs = new Set();
                const films = [];

                for (const row of rows) {
                    const name = (row[2] || "").trim();
                    if (name === "") {
                        continue;
                    }
                    let slug = makeSlug(name);
                    let count = 2;
                    while (usedSlugs.has(slug)) {
                        slug = `${makeSlug(name)}-${count++}`;
                    }
                    usedSlugs.add(slug);

                    const picture = (row[11] || "").trim();
                    const availability = (row[10] || "").trim();
                    films.push({
                        url_name: slug,
                        name: name,
                        og_film_or_information: (row[3] || "").trim(),
                        manufacturer: (row[4] || "").trim(),
                        reliability: Number(row[5]) || 0,
                        country: (row[6] || "").trim(),
                        begin_year: (row[7] || "").replace(/\u00a0/g, " ").trim(),
                        end_year: (row[8] || "").replace(/\u00a0/g, " ").trim(),
                        distributor: (row[9] || "").trim(),
                        availability: availability === "" ? 1 : Number(availability),
                        dx_extract: (row[0] || "").trim(),
                        dx_full: (row[1] || "").trim(),
                        picture: picture === "" ? "" : PICTURE_BASE + picture,
                        searchName: simplify(name),
                        searchManufacturer: simplify(row[4] || "")
                    });
                }
                return films;
            })
            .catch((error) => {
                filmTablePromise = null;           // allow a retry
                throw error;
            });
    }
    return filmTablePromise;
}

// Same job as the old online API, but answered from the local file.
// Returns { data: ... } so the rest of the code did not need to change.
async function fetchApi(path) {
    const films = await loadFilmTable();
    const url = new URL(path, "http://local");
    const query = url.searchParams;
    const limit = Number(query.get("limit")) || 100;

    // /api/film/<id>
    if (url.pathname.startsWith("/api/film/")) {
        const id = decodeURIComponent(url.pathname.slice("/api/film/".length));
        const found = films.find((film) => film.url_name === id);
        if (!found) {
            throw new Error("film not found");
        }
        return { data: found };
    }

    // /api/random : random films, taken from the ones on the market
    if (url.pathname === "/api/random") {
        const onMarket = films.filter((film) => film.availability >= 2);
        const pool = onMarket.length > 0 ? onMarket : films;
        const copy = pool.slice();
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return { data: copy.slice(0, limit) };
    }

    // /api/search?name= | manufacturer= | dx_full= | dx_extract= | dx_number=
    let matches = [];
    if (query.get("name") !== null) {
        const words = simplify(query.get("name")).split(/\s+/).filter(Boolean);
        matches = films.filter((film) => words.every((word) => film.searchName.includes(word)));
        const start = words.join(" ");
        matches.sort((a, b) => {
            const aFirst = a.searchName.startsWith(start) ? 0 : 1;
            const bFirst = b.searchName.startsWith(start) ? 0 : 1;
            return aFirst - bFirst || a.name.localeCompare(b.name);
        });
    } else if (query.get("manufacturer") !== null) {
        const text = simplify(query.get("manufacturer")).trim();
        matches = films.filter((film) => film.searchManufacturer.includes(text) || film.searchName.includes(text));
        matches.sort((a, b) => b.availability - a.availability || a.name.localeCompare(b.name));
    } else if (query.get("dx_full") !== null) {
        matches = films.filter((film) => film.dx_full === query.get("dx_full"));
    } else if (query.get("dx_extract") !== null) {
        matches = films.filter((film) => film.dx_extract === query.get("dx_extract"));
    } else if (query.get("dx_number") !== null) {
        const parts = query.get("dx_number").split("-").map((part) => parseInt(part, 10));
        const extract = parts[0] * 16 + parts[1];
        matches = films.filter((film) => film.dx_extract !== "" && parseInt(film.dx_extract, 10) === extract);
    }
    return { data: matches.slice(0, limit) };
}

// ----- 3b. Loading animation: a film strip rolls out of a canister -----
// startLoader() shows it and returns a function that finishes and removes it.
function startLoader(container) {
    const loader = document.createElement("div");
    loader.classList.add("loader");

    const row = document.createElement("div");
    row.classList.add("loader-row");

    const canister = document.createElement("div");
    canister.classList.add("canister");
    canister.textContent = "LOADING...";

    const track = document.createElement("div");
    track.classList.add("strip-track");
    const stripWindow = document.createElement("div");
    stripWindow.classList.add("strip-window");
    const strip = document.createElement("div");
    strip.classList.add("strip");
    for (let i = 0; i < 60; i++) {
        const frame = document.createElement("div");
        frame.classList.add("frame");
        strip.appendChild(frame);
    }

    stripWindow.appendChild(strip);
    track.appendChild(stripWindow);
    row.append(canister, track);

    const text = document.createElement("p");
    text.classList.add("loader-text");
    text.textContent = "Your film is loading...";

    loader.append(row, text);
    container.appendChild(loader);

    // The loading bar grows toward 90% while we wait, then jumps to 100% when finished
    let progress = 0;
    const timer = setInterval(() => {
        progress = progress + (90 - progress) * 0.12;
        stripWindow.style.width = `${progress}%`;
    }, 150);

    return () => {
        clearInterval(timer);
        stripWindow.style.width = "100%";
        setTimeout(() => loader.remove(), 350);
    };
}

// ----- 3c. Film data -----

// Turn one film from the API into a simple object we control
function normalizeFilm(raw) {
    return {
        id: raw.url_name,
        name: raw.name,
        info: raw.og_film_or_information || "",
        reliability: raw.reliability || 0,
        manufacturer: raw.manufacturer || "",
        country: raw.country || "",
        beginYear: raw.begin_year || "",
        endYear: raw.end_year || "",
        distributor: raw.distributor || "",
        availability: raw.availability === undefined || raw.availability === null ? 1 : raw.availability,
        dxExtract: raw.dx_extract || "",
        dxFull: raw.dx_full || "",
        image: raw.picture || ""
    };
}

// DX extract 1533 -> DX number "95-13" (same rule as the database)
function getDxNumber(dxExtract) {
    const number = parseInt(dxExtract, 10);
    if (isNaN(number) || number < 16 || number > 2047) {
        return "";
    }
    return `${Math.floor(number / 16)}-${number % 16}`;
}

// The database uses 0 = discontinued, 1 = unknown, 2 or 3 = on the market
function isAvailable(film) {
    return film.availability >= 2;
}

function getStatusText(film) {
    if (film.availability >= 2) {
        return "on the market";
    }
    if (film.availability === 0) {
        return "discontinued";
    }
    return "unknown";
}

// A rounded label: filled gold = on the market, outlined = not available
function makeStatusBadge(film) {
    const badge = document.createElement("span");
    badge.classList.add("status");
    if (isAvailable(film)) {
        badge.classList.add("status-on");
    }
    badge.textContent = getStatusText(film);
    return badge;
}

// First common ISO number found in the film name: "Kodak Portra 400 new" -> 400
function getIsoNumber(film) {
    const numbers = film.name.match(/\d+/g) || [];
    for (const text of numbers) {
        if (ISO_VALUES.includes(parseInt(text, 10))) {
            return parseInt(text, 10);
        }
    }
    return 0;
}

function isBlackAndWhite(film) {
    return /b&w|black|\bbw|hp5|tri-x|t-max|tmax|delta|fp4|apx|acros|neopan|pan f|xp2|fomapan/i.test(`${film.name} ${film.info}`);
}

// Lab process, guessed from the film name / emulsion text
function getProcess(film) {
    const text = `${film.name} ${film.info}`.toLowerCase();

    if (/slide|reversal|velvia|provia|ektachrome|e-6/.test(text)) {
        return "E-6";
    }
    if (/ecn|motion picture|vision3/.test(text)) {
        return "ECN-2";
    }
    if (isBlackAndWhite(film)) {
        return "Black & white";
    }
    return "C-41";
}

// Remember a film so the detail view does not need to ask the API again
function saveCurrentFilm(film) {
    sessionStorage.setItem("currentFilm", JSON.stringify(film));
}

function openFilmPage(film) {
    saveCurrentFilm(film);
    goTo(`results.html?film=${encodeURIComponent(film.id)}`);
}

// ----- 3d. Film pictures: your own file first, then the database picture -----
function getImageCandidates(film) {
    const candidates = [];
    for (const name of [film.id, film.name]) {
        for (const extension of LOCAL_IMAGE_EXTENSIONS) {
            const path = `${LOCAL_IMAGE_FOLDER}${encodeURIComponent(name)}${extension}`;
            if (!candidates.includes(path)) {
                candidates.push(path);
            }
        }
    }
    if (film.image !== "") {
        const fileName = film.image.split("/").pop();
        candidates.push(`${LOCAL_IMAGE_FOLDER}${fileName}`);      // images/<Pic from the CSV>
        candidates.push(film.image);
    }
    return candidates;
}

// Create an <img> that tries each candidate in turn; if all fail it becomes a text box
function createFilmPicture(film, imageClass, noImageClass, noImageText) {
    const candidates = getImageCandidates(film);
    let position = 0;

    const image = document.createElement("img");
    image.classList.add(imageClass);
    image.alt = `Package of ${film.name}`;
    image.loading = "lazy";
    image.src = candidates[0];

    // Event: this picture failed to load -> try the next one
    image.addEventListener("error", () => {
        position++;
        if (position < candidates.length) {
            image.src = candidates[position];
        } else {
            const placeholder = document.createElement("div");
            placeholder.classList.add(noImageClass);
            placeholder.textContent = noImageText;
            image.replaceWith(placeholder);
        }
    });
    return image;
}

// 4. HOME PAGE (index.html): search | Daily Mystery Roll
function initHomePage() {
    const searchForm = document.getElementById("search-form");
    const searchType = document.getElementById("search-type");
    const searchInput = document.getElementById("search-input");
    const randomButton = document.getElementById("random-button");
    const weatherBox = document.getElementById("weather-box");
    const weatherTip = document.getElementById("weather-tip");
    const loaderSlot = document.getElementById("loader-slot");
    const message = document.getElementById("message");

    // Application state: today's weather ideas (null until the weather is loaded)
    let weatherIdeas = null;

    function showMessage(text, isError) {
        message.textContent = text;
        message.classList.toggle("error", isError);
    }

    // Coming back from a search that found nothing: show the error and the old search
    const searchError = sessionStorage.getItem("searchError");
    if (searchError !== null) {
        showMessage(searchError, true);
        sessionStorage.removeItem("searchError");

        const last = JSON.parse(sessionStorage.getItem("lastQuery") || "{}");
        if (last.text) {
            searchType.value = last.type;
            searchInput.value = last.text;      // the user can edit it and search again
            searchInput.focus();
        }
    }

    // ----- Search -----

    // Event: submit the search form -> go to results.html
    searchForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const type = searchType.value;
        const text = searchInput.value.trim();

        if (text === "") {
            showMessage("Please type something to search.", true);
            return;
        }

        if (type === "dx") {
            const digits = text.replace(/\D/g, "");
            const isDxNumber = /^\d{1,3}\s*-\s*\d{1,2}$/.test(text);
            if (!isDxNumber && digits.length !== 4 && digits.length !== 6) {
                showMessage("Type a 6-digit DX code, a 4-digit extract, or a DX number like 87-7.", true);
                return;
            }
        }

        goTo(`results.html?type=${type}&q=${encodeURIComponent(text)}`);
    });

    // Event: typing in the search box clears an old error
    searchInput.addEventListener("input", () => {
        if (message.classList.contains("error")) {
            showMessage("", false);
        }
    });

    // Event: changing the search type updates the placeholder
    searchType.addEventListener("change", () => {
        switch (searchType.value) {
            case "dx":
                searchInput.placeholder = "e.g. 013994";
                break;
            case "manufacturer":
                searchInput.placeholder = "e.g. Kodak";
                break;
            default:
                searchInput.placeholder = "e.g. Kodak Portra 400";
        }
    });

    // Event: press "/" anywhere to jump to the search box
    document.addEventListener("keydown", (event) => {
        if (event.key === "/" && document.activeElement !== searchInput) {
            event.preventDefault();
            searchInput.focus();
        }
    });

    // ----- Today's weather -----

    // Turn a weather code (Open-Meteo) into a simple group
    function getWeatherGroup(code, isDay) {
        if (isDay === 0) return "night";
        if (code <= 1) return "clear";
        if (code <= 3) return "cloudy";
        if (code <= 48) return "fog";
        if (code <= 67) return "rain";
        if (code <= 77) return "snow";
        if (code <= 82) return "rain";
        if (code <= 86) return "snow";
        return "storm";
    }

    // Each weather group prefers a film speed range (ISO)
    function getIdeas(group) {
        switch (group) {
            case "clear":
                return { label: "Sunny", minIso: 25, maxIso: 200, blackAndWhite: false, tip: "Plenty of light: a slow film (ISO 25-200) gives fine grain." };
            case "cloudy":
                return { label: "Cloudy", minIso: 200, maxIso: 400, blackAndWhite: false, tip: "Soft light: a medium film (ISO 200-400) is a safe choice." };
            case "fog":
                return { label: "Foggy", minIso: 100, maxIso: 800, blackAndWhite: true, tip: "Moody light: black & white film (ISO 100-800) suits fog." };
            case "rain":
                return { label: "Rainy", minIso: 400, maxIso: 800, blackAndWhite: false, tip: "Dark and wet: a faster film (ISO 400-800) helps." };
            case "snow":
                return { label: "Snowy", minIso: 100, maxIso: 200, blackAndWhite: false, tip: "Bright snow: a slow film (ISO 100-200) avoids over-exposure." };
            case "storm":
                return { label: "Stormy", minIso: 400, maxIso: 3200, blackAndWhite: false, tip: "Very dark sky: use a fast film (ISO 400-3200)." };
            default:
                return { label: "Night", minIso: 800, maxIso: 3200, blackAndWhite: false, tip: "Low light: use a fast film (ISO 800-3200)." };
        }
    }

    // Weather picture from OpenWeather's free icon service (no key needed)
    function getIconCode(code, isDay) {
        let name = "01";
        if (code === 1 || code === 2) name = "02";
        else if (code === 3) name = "04";
        else if (code === 45 || code === 48) name = "50";
        else if (code >= 51 && code <= 57) name = "09";
        else if (code >= 61 && code <= 67) name = "10";
        else if (code >= 71 && code <= 77) name = "13";
        else if (code >= 80 && code <= 82) name = "09";
        else if (code >= 85 && code <= 86) name = "13";
        else if (code >= 95) name = "11";
        return name + (isDay === 0 ? "n" : "d");
    }

    // Ask for the user's location. After 2.5 seconds we use Toronto (keeps loading fast).
    function getLocation() {
        return new Promise((resolve) => {
            const toronto = { lat: 43.65, lon: -79.38, name: "Toronto" };
            if (!navigator.geolocation) {
                resolve(toronto);
                return;
            }
            navigator.geolocation.getCurrentPosition(
                (position) => resolve({
                    lat: position.coords.latitude,
                    lon: position.coords.longitude,
                    name: "your location"
                }),
                () => resolve(toronto),
                { timeout: 2500, maximumAge: 600000 }
            );
        });
    }

    // Render function: weather data -> the weather box
    function renderWeather(data, placeName, ideas) {
        weatherBox.replaceChildren();

        // Row 1: picture + big temperature
        const now = document.createElement("div");
        now.classList.add("weather-now");

        const icon = document.createElement("img");
        icon.classList.add("weather-icon");
        icon.src = `https://openweathermap.org/img/wn/${getIconCode(data.current.weather_code, data.current.is_day)}@2x.png`;
        icon.alt = ideas.label;
        icon.addEventListener("error", () => icon.remove());     // event: icon failed to load

        const info = document.createElement("div");
        const temperature = document.createElement("p");
        temperature.classList.add("temp");
        temperature.textContent = `${Math.round(data.current.temperature_2m)}°C`;

        const line = document.createElement("p");
        line.classList.add("weather-line");
        const tag = document.createElement("span");
        tag.classList.add("tag");
        tag.textContent = ideas.label;
        line.append(tag, ` ${placeName}`);

        const range = document.createElement("p");
        range.classList.add("weather-line");
        range.textContent = `High ${Math.round(data.daily.temperature_2m_max[0])}° / Low ${Math.round(data.daily.temperature_2m_min[0])}°`;

        info.append(temperature, line, range);
        now.append(icon, info);

        // Row 2: bars = temperature across the day
        const bars = document.createElement("div");
        bars.classList.add("day-bars");

        const hours = [6, 9, 12, 15, 18, 21];
        const temperatures = hours.map((hour) => data.hourly.temperature_2m[hour]);
        const lowest = Math.min(...temperatures);
        const highest = Math.max(...temperatures);

        hours.forEach((hour, i) => {
            const column = document.createElement("div");
            column.classList.add("bar-col");

            const value = document.createElement("span");
            value.textContent = `${Math.round(temperatures[i])}°`;

            const bar = document.createElement("div");
            bar.classList.add("bar");
            bar.style.height = `${20 + ((temperatures[i] - lowest) / (highest - lowest || 1)) * 50}px`;

            const label = document.createElement("span");
            label.textContent = `${hour}h`;

            column.append(value, bar, label);
            bars.appendChild(column);
        });

        weatherBox.append(now, bars);
        weatherTip.textContent = ideas.tip;
    }

    // Load today's weather (with the loading animation)
    async function showWeather() {
        const stopLoader = startLoader(loaderSlot);
        try {
            const place = await getLocation();
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
                "&current=temperature_2m,weather_code,is_day&hourly=temperature_2m" +
                "&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1";
            const data = await fetchJson(url);

            weatherIdeas = getIdeas(getWeatherGroup(data.current.weather_code, data.current.is_day));
            renderWeather(data, place.name, weatherIdeas);
        } catch (error) {
            weatherBox.textContent = "Could not load today's weather.";
            weatherTip.textContent = "The button below will still pick a film that is on the market.";
        } finally {
            stopLoader();
        }
    }

    // ----- Daily Mystery Roll: a random film (ONLY films that are on the market) -----

    // Films already suggested to this user (so we never repeat)
    function getSeenList() {
        return JSON.parse(localStorage.getItem("seenFilms") || "[]");
    }

    // Does this film fit today's weather? (true for every film if the weather is unknown)
    function fitsWeather(film) {
        if (weatherIdeas === null) {
            return true;
        }
        const iso = getIsoNumber(film);
        const fitsIso = iso >= weatherIdeas.minIso && iso <= weatherIdeas.maxIso;
        const fitsColour = weatherIdeas.blackAndWhite ? isBlackAndWhite(film) : true;
        return fitsIso && fitsColour;
    }

    // Event: click the random button
    randomButton.addEventListener("click", async () => {
        randomButton.disabled = true;
        showMessage("", false);
        const stopLoader = startLoader(loaderSlot);

        try {
            const deadline = Date.now() + LOAD_LIMIT_MS;
            const seen = getSeenList();
            const pool = [];      // films on the market, not seen yet
            let fitting = [];     // the ones that also fit the weather

            // Ask for random films (at most 2 times) until one fits the weather
            for (let attempt = 0; attempt < 2 && fitting.length === 0; attempt++) {
                if (Date.now() > deadline - 800) {
                    break;
                }
                const data = await fetchApi("/api/random?limit=101", false, deadline);
                for (const raw of data.data) {
                    const film = normalizeFilm(raw);
                    const isNew = !seen.includes(film.id) && !pool.some((item) => item.id === film.id);
                    if (isAvailable(film) && isNew) {          // available films only
                        pool.push(film);
                    }
                }
                fitting = pool.filter(fitsWeather);
            }

            if (pool.length === 0) {
                showMessage("No new film on the market found. Press the button again.", true);
                return;
            }

            const choices = fitting.length > 0 ? fitting : pool;
            const picked = choices[Math.floor(Math.random() * choices.length)];

            seen.push(picked.id);
            localStorage.setItem("seenFilms", JSON.stringify(seen));

            // The film page shows this note at the top
            let note = "Today's film: on the market";
            if (weatherIdeas !== null) {
                note += fitting.length > 0
                    ? ` and chosen for ${weatherIdeas.label.toLowerCase()} weather.`
                    : `. No film on the market matched ${weatherIdeas.label.toLowerCase()} weather exactly, so this is a random one.`;
            }
            sessionStorage.setItem("pickNote", note);

            openFilmPage(picked);
        } catch (error) {
            showMessage(`Something went wrong: ${error.message}.`, true);
        } finally {
            stopLoader();
            randomButton.disabled = false;
        }
    });

    // Event: when the page is ready, load the weather
    window.addEventListener("load", showWeather);
}

// 5. RESULTS PAGE (results.html): list view + film details
function initResultsPage() {
    const params = new URLSearchParams(window.location.search);
    const filmId = params.get("film");
    const searchType = params.get("type") || "name";
    const searchText = params.get("q") || "";

    const message = document.getElementById("message");
    const loaderSlot = document.getElementById("loader-slot");
    const listView = document.getElementById("list-view");
    const detailView = document.getElementById("detail");
    const backLink = document.getElementById("back-link");

    function showError(text) {
        message.textContent = text;
        message.classList.add("error");
    }

    // VIEW 1: list of results (with filters)

    // ----- Filters: checkboxes inside the Filter button -----
    const filterToggle = document.getElementById("filter-toggle");
    const filterForm = document.getElementById("filter-form");
    const selectedAvail = params.get("avail") ? params.get("avail").split(",") : [];
    const selectedTypes = params.get("ftype") ? params.get("ftype").split(",") : [];

    // Inside one group the ticked boxes work as "or"; the two groups work as "and"
    function matchesAvailability(film) {
        if (selectedAvail.length === 0) return true;
        if (selectedAvail.includes("available") && isAvailable(film)) return true;
        if (selectedAvail.includes("discontinued") && film.availability === 0) return true;
        return false;
    }

    function matchesType(film) {
        if (selectedTypes.length === 0) return true;
        const process = getProcess(film);
        if (selectedTypes.includes("bw") && process === "Black & white") return true;
        if (selectedTypes.includes("colour") && process === "C-41") return true;
        if (selectedTypes.includes("e6") && process === "E-6") return true;
        if (selectedTypes.includes("ecn2") && process === "ECN-2") return true;
        return false;
    }

    // Tick the boxes that are in the address, and show how many filters are on
    for (const box of filterForm.querySelectorAll("input[type=checkbox]")) {
        box.checked = selectedAvail.includes(box.value) || selectedTypes.includes(box.value);
    }
    if (selectedAvail.length + selectedTypes.length > 0) {
        filterToggle.textContent = `Filter (${selectedAvail.length + selectedTypes.length})`;
    }

    // Event: click Filter -> open / close the options
    filterToggle.addEventListener("click", () => filterForm.classList.toggle("hidden"));

    // Event: click Apply -> reload the page with the chosen filters in the address
    filterForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const newParams = new URLSearchParams();
        newParams.set("type", searchType);
        newParams.set("q", searchText);

        const avail = Array.from(filterForm.querySelectorAll("input[name=avail]:checked")).map((box) => box.value);
        const types = Array.from(filterForm.querySelectorAll("input[name=ftype]:checked")).map((box) => box.value);
        if (avail.length > 0) newParams.set("avail", avail.join(","));
        if (types.length > 0) newParams.set("ftype", types.join(","));

        goTo(`results.html?${newParams.toString()}`);
    });

    // Event: click Clear -> reload without filters
    document.getElementById("filter-clear").addEventListener("click", () => {
        goTo(`results.html?type=${searchType}&q=${encodeURIComponent(searchText)}`);
    });

    // ----- Search and list -----

    // Build the API address for the chosen search type
    function buildSearchPath(type, text) {
        const encoded = encodeURIComponent(text);

        if (type === "manufacturer") {
            return `/api/search?manufacturer=${encoded}&limit=100`;
        }
        if (type === "dx") {
            const digits = text.replace(/\D/g, "");
            if (/^\d{1,3}\s*-\s*\d{1,2}$/.test(text)) {
                return `/api/search?dx_number=${encoded}&limit=100`;
            }
            if (digits.length === 6) {
                return `/api/search?dx_full=${digits}&limit=100`;
            }
            if (digits.length === 4) {
                return `/api/search?dx_extract=${digits}&limit=100`;
            }
            return "";
        }
        return `/api/search?name=${encoded}&limit=100`;
    }

    // Write one "Label: value" line (skipped when there is no value)
    function addLine(parent, label, value) {
        const line = document.createElement("p");
        line.classList.add("line");

        const strong = document.createElement("strong");
        strong.textContent = `${label}: `;
        line.appendChild(strong);

        if (typeof value === "string") {
            if (value === "") {
                return;
            }
            line.append(value);
        } else {
            line.appendChild(value);       // an element, e.g. the availability badge
        }
        parent.appendChild(line);
    }

    // Render function: state (films) -> cards
    function renderFilmList(films) {
        const list = document.getElementById("film-list");
        list.replaceChildren();

        for (const film of films) {
            const card = document.createElement("article");
            card.classList.add("film-card");

            // Featured image on top
            card.appendChild(createFilmPicture(film, "card-image", "card-noimage", "No image available"));

            // Text below
            const body = document.createElement("div");
            body.classList.add("card-body");

            const title = document.createElement("h3");
            const link = document.createElement("a");
            link.href = `results.html?film=${encodeURIComponent(film.id)}`;
            link.textContent = film.name;
            link.addEventListener("click", () => saveCurrentFilm(film));      // event: open details
            title.appendChild(link);
            body.appendChild(title);

            addLine(body, "DX number", getDxNumber(film.dxExtract));
            addLine(body, "DX full code", film.dxFull);
            addLine(body, "Manufacturer", film.manufacturer);
            addLine(body, "Years", film.beginYear || film.endYear ? `${film.beginYear || "?"} - ${film.endYear || "present"}` : "");
            addLine(body, "Availability", makeStatusBadge(film));

            card.appendChild(body);
            list.appendChild(card);
        }
    }

    async function showListPage() {
        const path = buildSearchPath(searchType, searchText);
        if (searchText === "" || path === "") {
            showError("Nothing to search. Go back and type a film name, a manufacturer or a DX code.");
            return;
        }

        sessionStorage.setItem("lastSearch", window.location.search);      // for the Back link
        document.title = `Results for ${searchText} - Film Finder`;
        const stopLoader = startLoader(loaderSlot);

        try {
            const data = await fetchApi(path, true);
            const allFilms = data.data.map(normalizeFilm);

            // The search itself found nothing -> back to the home page with an error
            if (allFilms.length === 0) {
                sessionStorage.setItem("searchError", `No results found for “${searchText}”. Try one or two words only.`);
                sessionStorage.setItem("lastQuery", JSON.stringify({ type: searchType, text: searchText }));
                goTo("index.html");
                return;
            }

            const films = allFilms.filter((film) => matchesAvailability(film) && matchesType(film));

            let label = `“${searchText}”`;
            if (searchType === "dx") {
                label = `DX code: ${searchText}`;
            } else if (searchType === "manufacturer") {
                label = `manufacturer: ${searchText}`;
            }

            document.getElementById("result-title").textContent = `Results for ${label}.`;
            document.getElementById("result-count").textContent = `Found ${films.length} matching results. Click a film to see details.`;

            renderFilmList(films);
            if (films.length === 0) {
                message.textContent = "No films match these filters. Open Filter and change them.";
            }
            listView.classList.remove("hidden");
        } catch (error) {
            showError(`Something went wrong: ${error.message}.`);
        } finally {
            stopLoader();
        }
    }

    // ------------------------------------------------------
    // VIEW 2: one film
    // ------------------------------------------------------

    function addInfoRow(list, label, value) {
        const row = document.createElement("div");
        row.classList.add("info-row");

        const term = document.createElement("dt");
        term.textContent = label;

        const description = document.createElement("dd");
        description.textContent = value || "Not listed";

        row.append(term, description);
        list.appendChild(row);
        return description;
    }

    // ----- Sample photos (state -> render -> slide) -----
    let photos = [];          // state: the photos to show
    let photoIndex = 0;       // state: which photo is visible

    const carousel = document.getElementById("carousel");
    const slideTrack = document.getElementById("slide-track");
    const slideCount = document.getElementById("slide-count");
    const galleryNote = document.getElementById("gallery-note");
    const prevButton = document.getElementById("prev-button");
    const nextButton = document.getElementById("next-button");

    // Show photo number "index" (the track slides sideways, smoothly)
    function moveToPhoto(index) {
        if (photos.length === 0) {
            return;
        }
        photoIndex = (index + photos.length) % photos.length;
        slideTrack.style.transform = `translateX(${-photoIndex * 100}%)`;
        slideCount.textContent = `${photoIndex + 1} / ${photos.length}`;
    }

    // Render function: photos -> slides
    function renderPhotos() {
        slideTrack.replaceChildren();

        if (photos.length === 0) {
            carousel.classList.add("hidden");
            slideCount.textContent = "";
            galleryNote.textContent = "No images for reference";
            return;
        }

        galleryNote.textContent = "";
        carousel.classList.remove("hidden");

        // Arrows only make sense with 2 or more photos
        prevButton.classList.toggle("hidden", photos.length < 2);
        nextButton.classList.toggle("hidden", photos.length < 2);

        for (const photo of photos) {
            const slide = document.createElement("figure");
            slide.classList.add("slide");

            const image = document.createElement("img");
            image.src = photo.url;
            image.alt = `Sample photo from ${photo.source}`;
            image.addEventListener("error", () => {          // event: broken photo
                if (photo.backup && image.src !== photo.backup) {
                    image.src = photo.backup;                 // try the small version first
                    return;
                }
                photos = photos.filter((item) => item !== photo);
                photoIndex = 0;
                renderPhotos();
            });

            const source = document.createElement("p");
            source.classList.add("slide-source");
            const link = document.createElement("a");
            link.href = photo.sourceUrl;
            link.target = "_blank";
            link.rel = "noopener";
            link.textContent = `Source: ${photo.source}`;
            source.appendChild(link);

            slide.append(image, source);
            slideTrack.appendChild(slide);
        }
        moveToPhoto(photoIndex);
    }

    // Photos from Wikimedia Commons (no key needed)
    async function searchCommonsPhotos(film) {
        const query = encodeURIComponent(film.name);
        const url = "https://commons.wikimedia.org/w/api.php?action=query&generator=search" +
            `&gsrsearch=${query}&gsrnamespace=6&gsrlimit=8&prop=imageinfo` +
            "&iiprop=url&iiurlwidth=800&format=json&origin=*";
        const data = await fetchJson(url);
        const pages = data.query ? Object.values(data.query.pages) : [];
        const found = [];

        for (const page of pages) {
            const info = page.imageinfo ? page.imageinfo[0] : null;
            if (info && /\.(jpe?g|png)$/i.test(page.title)) {
                found.push({ url: info.thumburl, backup: "", source: "Wikimedia Commons", sourceUrl: info.descriptionurl });
            }
        }
        return found;
    }

    async function loadPhotos(film) {
        const cacheName = `photos:${film.id}`;
        const cached = localStorage.getItem(cacheName);
        if (cached !== null) {
            photos = JSON.parse(cached);
            renderPhotos();
            return;
        }

        let found = [];
        if (found.length === 0) {
            try {
                found = await searchCommonsPhotos(film);
            } catch (error) {
                found = [];
            }
        }

        if (found.length > 0) {
            localStorage.setItem(cacheName, JSON.stringify(found));     // saves Google's daily quota
        }
        photos = found;
        renderPhotos();
    }

    // Events: previous / next photo
    prevButton.addEventListener("click", () => moveToPhoto(photoIndex - 1));
    nextButton.addEventListener("click", () => moveToPhoto(photoIndex + 1));

    // Event: arrow keys change the photo too
    document.addEventListener("keydown", (event) => {
        if (event.key === "ArrowLeft") {
            moveToPhoto(photoIndex - 1);
        } else if (event.key === "ArrowRight") {
            moveToPhoto(photoIndex + 1);
        }
    });

    // ----- Film details -----

    // Render function for the detail view
    function renderDetail(film) {
        document.title = `${film.name} - Film Finder`;
        document.getElementById("film-title").textContent = film.name.toUpperCase();

        // The Back link goes back to the last search (it keeps the filters)
        const lastSearch = sessionStorage.getItem("lastSearch");
        if (lastSearch !== null) {
            backLink.href = `index.html`;
            backLink.textContent = "< Back to Homepage";
        }

        // Note from the "Roll the canister!" button
        const pickNote = sessionStorage.getItem("pickNote");
        if (pickNote !== null) {
            const noteBox = document.getElementById("pick-note");
            noteBox.textContent = pickNote;
            noteBox.classList.remove("hidden");
            sessionStorage.removeItem("pickNote");
        }

        // Featured image
        document.getElementById("image-box").appendChild(
            createFilmPicture(film, "package-img", "no-image", "No package picture for this film yet.")
        );

        // Info list
        const list = document.getElementById("info-list");
        const years = (film.beginYear || film.endYear)
            ? `${film.beginYear || "?"} - ${film.endYear || "present"}`
            : "";
        const hasDx = film.dxExtract !== "" || film.dxFull !== "";

        addInfoRow(list, "Manufacturer", film.manufacturer);
        addInfoRow(list, "Film format", hasDx ? "35mm (135, DX coded)" : "");
        addInfoRow(list, "Exposures", "Not listed. 35mm rolls are usually sold as 12, 24 or 36.");
        addInfoRow(list, "Lab process", getProcess(film));
        addInfoRow(list, "DX number", getDxNumber(film.dxExtract));
        addInfoRow(list, "DX extract", film.dxExtract);
        addInfoRow(list, "DX full code", film.dxFull);
        addInfoRow(list, "Origin", film.country);
        addInfoRow(list, "Distributor", film.distributor);
        addInfoRow(list, "Years produced", years);

        const availability = addInfoRow(list, "Availability", "");
        availability.replaceChildren(makeStatusBadge(film));

        detailView.classList.remove("hidden");
        loadPhotos(film);          // photos load in the background
    }

    async function showDetailPage() {
        // First try the film saved by the previous page (instant)
        const saved = sessionStorage.getItem("currentFilm");
        if (saved !== null) {
            const film = JSON.parse(saved);
            if (film.id === filmId) {
                renderDetail(film);
                return;
            }
        }

        // Otherwise ask the API
        const stopLoader = startLoader(loaderSlot);
        try {
            const data = await fetchApi(`/api/film/${encodeURIComponent(filmId)}`, true);
            renderDetail(normalizeFilm(data.data));
        } catch (error) {
            showError("Could not load this film. Go back and search again.");
        } finally {
            stopLoader();
        }
    }

    // Event: when the page is ready, show the right view
    window.addEventListener("load", () => {
        if (filmId !== null) {
            showDetailPage();
        } else {
            showListPage();
        }
    });
}

// 6. START THE RIGHT PAGE
if (document.getElementById("search-form") !== null) {
    initHomePage();
}
if (document.getElementById("film-list") !== null) {
    initResultsPage();
}
