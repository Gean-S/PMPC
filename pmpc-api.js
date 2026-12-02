/* ========================================================================
   PMPC — API & DOSSIÊ (arquivo separado)
   Lógica de clima (Open-Meteo), eventos (NASA EONET) e estrutura do dossiê
   Pública, gratuita e sem chave de acesso.
   ======================================================================== */

(function () {
'use strict';

// --------------------------------------------------------------------------
// ATRIBUIÇÃO SEGURA (evita erros online se algum elemento faltar)
// --------------------------------------------------------------------------
function safeSet(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value != null ? String(value) : '';
}
function safeSetImg(id, src) {
  const el = document.getElementById(id);
  if (el) el.src = src || '';
}
function safeInner(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html != null ? String(html) : '';
}

// --------------------------------------------------------------------------
// DESCRIÇÃO DO CÓDIGO DO CLIMA (Open-Meteo WMO)
// --------------------------------------------------------------------------
function weatherDescription(code) {
  if (code === 0) return 'Céu limpo';
  if ([1, 2, 3].includes(code)) return 'Nublado';
  if ([45, 48].includes(code)) return 'Neblina';
  if ([51, 53, 55, 56, 57].includes(code)) return 'Garoa';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'Chuva';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Neve';
  if ([95, 96, 99].includes(code)) return 'Trovoada';
  return 'Condição variável';
}

// --------------------------------------------------------------------------
// CLIMA DO CONTINENTE (Open-Meteo)
// --------------------------------------------------------------------------
let continentRequestToken = 0;
const CONTINENT_API_CACHE = new Map();

async function loadContinentDossier(continentId, data) {
  const token = ++continentRequestToken;
  const code = window.CONTINENT_CODES ? window.CONTINENT_CODES[continentId] || '0' : '0';
  const anchor = window.CONTINENT_COORDS_BY_CODE ? window.CONTINENT_COORDS_BY_CODE[code] : null;
  const summary = document.getElementById('continent-api-summary');
  const updatedLabel = document.getElementById('continent-api-updated');
  if (!anchor || !summary) return;

  summary.textContent = `Consultando ${anchor.country} para montar o diagnóstico de ${data.nome}…`;
  updatedLabel.textContent = 'Open-Meteo · solicitação em andamento';

  try {
    let payload = CONTINENT_API_CACHE.get(code);
    if (!payload || Date.now() - payload.fetchedAt > 6 * 60 * 60 * 1000) {
      const params = new URLSearchParams({
        latitude: anchor.lat,
        longitude: anchor.lon,
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m,weather_code',
        daily: 'temperature_2m_max,precipitation_sum,precipitation_probability_max,weather_code',
        forecast_days: '7',
        timezone: 'auto',
        temperature_unit: 'celsius',
        wind_speed_unit: 'kmh',
        precipitation_unit: 'mm'
      });
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (!response.ok) throw new Error('continent weather request failed');
      payload = { ...(await response.json()), fetchedAt: Date.now() };
      CONTINENT_API_CACHE.set(code, payload);
    }
    if (token !== continentRequestToken) return;
    const current = payload.current;
    const temp = Math.round(current.temperature_2m);
    const feels = Math.round(current.apparent_temperature);
    const wind = Math.round(current.wind_speed_10m);
    const rain = Number(current.precipitation || 0).toFixed(1);
    const humidity = Math.round(current.relative_humidity_2m);
    const condition = weatherDescription(current.weather_code);
    const rainfallNextThreeDays = (payload.daily.precipitation_sum || []).slice(0, 3).reduce((total, value) => total + Number(value || 0), 0);
    const highestRainProbability = Math.max(0, ...(payload.daily.precipitation_probability_max || []).slice(0, 3).map(value => Number(value || 0)));

    safeSet('panel-continent-desc', `${data.nome}: ${condition} em ${anchor.country}, ${temp}°C, vento de ${wind} km/h e ${rain} mm de precipitação atual. Previsão de chuva de ${rainfallNextThreeDays.toFixed(1)} mm nos próximos 3 dias. ${data.desc}`);
    safeSet('continent-api-summary', `${anchor.country}: ${temp}°C · vento ${wind} km/h · umidade ${humidity}% · chuva prevista em 3 dias: ${rainfallNextThreeDays.toFixed(1)} mm (probabilidade máxima ${highestRainProbability}%)`);
    safeSet('continent-api-updated', `API Open-Meteo · atualizado ${new Date(current.time).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`);
    safeSet('general-contingency-text', `Leitura atual da API para ${anchor.country}: ${condition}, ${temp}°C e vento de ${wind} km/h. Use os protocolos abaixo como orientação educativa e confirme decisões nos alertas oficiais locais.`);

    const didactic = document.getElementById('didactic-explanation-text');
    if (didactic) {
      didactic.textContent = `A linha mostra as máximas diárias previstas e as barras mostram a chuva acumulada prevista nos próximos 7 dias em ${anchor.country}. É uma previsão de modelo, não um registro nem um alerta oficial.`;
    }

    if (typeof window.updateForecastCharts === 'function') {
      window.updateForecastCharts(payload.daily);
    }
  } catch (error) {
    if (token !== continentRequestToken) return;
    safeSet('continent-api-summary', 'API meteorológica indisponível; mantendo o diagnóstico editorial de referência.');
    safeSet('continent-api-updated', 'Confirme alertas oficiais locais antes de agir.');
  }
}

// --------------------------------------------------------------------------
// CLIMA DO PAÍS (Open-Meteo)
// --------------------------------------------------------------------------
const WEATHER_CACHE = new Map();
let activeWeatherCountryId = null;
const EONET_API_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=500';
let eonetEventsCache = null;
let eonetRequestToken = 0;

async function loadCountryWeather(country) {
  if (!country || !country.lat || !country.lon) return;
  const cacheKey = country.id;
  try {
    let weather = WEATHER_CACHE.get(cacheKey);
    if (!weather || Date.now() - weather.fetchedAt > 6 * 60 * 60 * 1000) {
      const params = new URLSearchParams({
        latitude: country.lat,
        longitude: country.lon,
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m,weather_code',
        daily: 'temperature_2m_max,precipitation_sum,precipitation_probability_max,weather_code',
        forecast_days: '7',
        timezone: 'auto',
        temperature_unit: 'celsius',
        wind_speed_unit: 'kmh',
        precipitation_unit: 'mm'
      });
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (!response.ok) throw new Error('weather request failed');
      const json = await response.json();
      weather = { ...json, fetchedAt: Date.now() };
      WEATHER_CACHE.set(cacheKey, weather);
    }
    const current = weather.current;
    const daily = weather.daily;
    if (!daily || !Array.isArray(daily.time) || !Array.isArray(daily.precipitation_sum) || daily.time.length !== daily.precipitation_sum.length) {
      throw new Error('weather response is missing its daily precipitation forecast');
    }
    const updated = new Date(current.time).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    const rainfallTotal = daily.precipitation_sum.reduce((total, value) => total + Number(value || 0), 0);
    const peakRainIndex = daily.precipitation_sum.reduce((peakIndex, value, index, values) => Number(value || 0) > Number(values[peakIndex] || 0) ? index : peakIndex, 0);
    const peakRainDate = new Date(`${daily.time[peakRainIndex]}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    const peakRainChance = daily.precipitation_probability_max && Number.isFinite(Number(daily.precipitation_probability_max[peakRainIndex]))
      ? ` Probabilidade máxima nesse dia: ${Math.round(Number(daily.precipitation_probability_max[peakRainIndex]))}%.`
      : '';
    if (activeWeatherCountryId !== country.id) {
      document.querySelectorAll(`[data-weather-card="${country.id}"]`).forEach(el => {
        el.textContent = `Agora: ${Math.round(current.temperature_2m)}°C · ${weatherDescription(current.weather_code)}`;
      });
      return;
    }
    safeSet('modal-weather-state', `${weatherDescription(current.weather_code)} · ${country.city || 'local selecionado'}`);
    safeSet('modal-weather-updated', `Atualizado em ${updated} · API Open-Meteo · modelo meteorológico de referência`);
    safeSet('modal-weather-temp', `${Math.round(current.temperature_2m)}°C`);
    safeSet('modal-weather-feels', `${Math.round(current.apparent_temperature)}°C`);
    safeSet('modal-weather-rain', `${Number(current.precipitation || 0).toFixed(1)} mm`);
    safeSet('modal-weather-wind', `${Math.round(current.wind_speed_10m)} km/h`);
    safeSet('modal-weather-humidity', `${Math.round(current.relative_humidity_2m)}%`);
    safeSet('modal-weather-rain-forecast', `Acumulado previsto: ${rainfallTotal.toFixed(1)} mm em 7 dias. Maior volume diário: ${Number(daily.precipitation_sum[peakRainIndex] || 0).toFixed(1)} mm em ${peakRainDate}.${peakRainChance}`);
    document.querySelectorAll(`[data-weather-card="${country.id}"]`).forEach(el => {
      el.textContent = `Agora: ${Math.round(current.temperature_2m)}°C · ${weatherDescription(current.weather_code)}`;
    });
  } catch (error) {
    if (activeWeatherCountryId !== country.id) return;
    safeSet('modal-weather-state', 'Meteorologia indisponível no momento');
    safeSet('modal-weather-updated', 'Consulte os alertas oficiais locais; o dossiê educativo continua disponível.');
    safeSet('modal-weather-rain-forecast', 'Previsão diária indisponível. Consulte os alertas oficiais do INMET e da Defesa Civil.');
    document.querySelectorAll(`[data-weather-card="${country.id}"]`).forEach(el => {
      el.textContent = 'Meteorologia: consulte o alerta local';
    });
    console.warn('Open-Meteo:', error);
  }
}

function preloadCountryWeather(countries) {
  countries.forEach(country => loadCountryWeather(country));
}

function distanceInKm(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getCoordinatePairs(value, pairs = []) {
  if (!Array.isArray(value)) return pairs;
  const longitude = Number(value[0]);
  const latitude = Number(value[1]);
  if (value.length >= 2 && Number.isFinite(longitude) && Number.isFinite(latitude)) {
    pairs.push([longitude, latitude]);
  } else {
    value.forEach(item => getCoordinatePairs(item, pairs));
  }
  return pairs;
}

async function loadNearbyEonetEvent(country) {
  const requestToken = ++eonetRequestToken;
  const state = document.getElementById('modal-eonet-state');
  const detail = document.getElementById('modal-eonet-detail');
  const source = document.getElementById('modal-eonet-source');
  if (!state || !detail || !source || !country.lat || !country.lon) return;

  state.textContent = 'Consultando eventos ativos próximos…';
  detail.textContent = 'NASA EONET · busca em até 500 km do ponto de referência.';
  source.hidden = true;

  try {
    if (!eonetEventsCache || Date.now() - eonetEventsCache.fetchedAt > 30 * 60 * 1000) {
      const response = await fetch(EONET_API_URL);
      if (!response.ok) throw new Error(`NASA EONET request failed (${response.status})`);
      const data = await response.json();
      if (!Array.isArray(data.events)) throw new Error('NASA EONET returned an invalid events list');
      eonetEventsCache = { events: data.events, fetchedAt: Date.now() };
    }
    if (requestToken !== eonetRequestToken || activeWeatherCountryId !== country.id) return;

    const nearest = eonetEventsCache.events.flatMap(event => (event.geometry || []).flatMap(geometry =>
      getCoordinatePairs(geometry.coordinates).map(([lon, lat]) => ({
        event,
        distance: distanceInKm(country.lat, country.lon, lat, lon)
      }))
    )).sort((a, b) => a.distance - b.distance)[0];

    if (!nearest || nearest.distance > 500) {
      state.textContent = 'Nenhum evento ativo da NASA EONET encontrado no raio consultado.';
      detail.textContent = `Área consultada: até 500 km de ${country.city || country.nome}.`;
      source.href = EONET_API_URL;
      source.textContent = 'Ver eventos abertos na NASA EONET';
      source.hidden = false;
      return;
    }

    const event = nearest.event;
    const category = (event.categories || []).map(item => item.title).filter(Boolean).join(', ');
    state.textContent = event.title || 'Evento ativo';
    detail.textContent = `${category ? `${category} · ` : ''}${Math.round(nearest.distance)} km de ${country.city || country.nome}`;
    const eventSource = event.sources && event.sources.find(item => /^https?:\/\//i.test(item.url || ''));
    const eventLink = eventSource ? eventSource.url : event.link;
    if (eventLink && /^https?:\/\//i.test(eventLink)) {
      source.href = eventLink;
      source.textContent = eventSource ? `Abrir fonte do evento · ${eventSource.id || 'NASA EONET'}` : 'Abrir registro na NASA EONET';
      source.hidden = false;
    }
  } catch (error) {
    if (requestToken !== eonetRequestToken || activeWeatherCountryId !== country.id) return;
    state.textContent = 'NASA EONET indisponível no momento.';
    detail.textContent = 'As orientações educativas continuam disponíveis; tente consultar novamente mais tarde.';
    source.href = EONET_API_URL;
    source.textContent = 'Consultar a API NASA EONET';
    source.hidden = false;
    console.warn('NASA EONET:', error);
  }
}

// --------------------------------------------------------------------------
// MODAL DO PAÍS (DOSSIÊ)
// --------------------------------------------------------------------------
function openCountryInNewTab(countryId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = `pais=${encodeURIComponent(countryId)}`;
  const newTab = window.open(url.href, '_blank', 'noopener,noreferrer');
  if (!newTab) window.location.href = url.href;
}

function findCountryById(countryId) {
  if (!window.CONTINENT_DATA) return null;
  for (const [regionId, region] of Object.entries(window.CONTINENT_DATA)) {
    const country = region.countries.find(item => item.id === countryId);
    if (country) return { country, regionId, regionName: region.nome };
  }
  return null;
}

function openCountryModal(country, regionName) {
  if (!country) return;

  const manualImages = Array.isArray(window.COUNTRY_MANUAL_IMAGES?.[country.id])
    ? window.COUNTRY_MANUAL_IMAGES[country.id].slice(0, 3)
    : [];
  const canDisplayManualImage = image => image?.url && image.authorized !== false;
  const gallery = document.querySelector('.country-dossier-gallery');
  const imageSlots = [
    { image: 'modal-country-img' },
    { image: 'modal-country-img-2', caption: 'modal-country-caption-2', source: 'modal-country-image-source-2', license: 'modal-country-image-license-2' },
    { image: 'modal-country-img-3', caption: 'modal-country-caption-3', source: 'modal-country-image-source-3', license: 'modal-country-image-license-3' }
  ];
  imageSlots.forEach((slot, index) => {
    const record = manualImages[index];
    const image = document.getElementById(slot.image);
    const figure = slot.caption && image?.closest('figure');
    if (image) {
      image.removeAttribute('src');
      image.hidden = true;
      image.onerror = () => {
        image.hidden = true;
        if (figure) figure.hidden = true;
        if (gallery) gallery.hidden = ![...gallery.querySelectorAll('img')].some(galleryImage => !galleryImage.hidden);
        const status = document.getElementById('modal-country-images-status');
        if (status) {
          status.hidden = false;
          status.textContent = 'A URL no campo url não carregou uma imagem direta. Use o link do arquivo da foto, não o link da matéria.';
        }
      };
      if (canDisplayManualImage(record)) {
        image.alt = `${country.nome}: ${record.titulo || 'imagem contextual'}`;
        image.hidden = false;
        image.src = record.url;
      }
    }
    if (figure) figure.hidden = !canDisplayManualImage(record);
    if (slot.caption) {
      safeSet(slot.caption, record
        ? `${record.titulo || 'Imagem contextual'}${record.ano ? ` · ${record.ano}` : ''}`
        : `Imagem de contexto de ${country.nome}`);
      const caption = document.getElementById(slot.caption)?.closest('figcaption');
      if (caption) {
        caption.hidden = !record?.titulo && !record?.ano && !record?.sourceUrl && !record?.licenseUrl;
      }
    }
    if (slot.source) {
      const source = document.getElementById(slot.source);
      if (source) {
        source.hidden = !record?.sourceUrl;
        if (record?.sourceUrl) {
          source.href = record.sourceUrl;
          source.textContent = `${record.autor || 'Autor não informado'} · ${record.licenca || 'Licença não informada'}`;
        }
      }
    }
    if (slot.license) {
      const license = document.getElementById(slot.license);
      if (license) {
        license.hidden = !record?.licenseUrl;
        if (record?.licenseUrl) {
          license.href = record.licenseUrl;
          license.textContent = 'Termos da licença';
        }
      }
    }
  });
  if (gallery) gallery.hidden = !manualImages.slice(1).some(canDisplayManualImage);
  const manualImage = manualImages[0];
  const imageCredit = document.getElementById('modal-country-img-credit');
  if (imageCredit) {
    imageCredit.replaceChildren();
    imageCredit.hidden = true;
    if (manualImage && (manualImage.autor || manualImage.licenca || manualImage.sourceUrl || manualImage.titulo || manualImage.ano)) {
      const note = canDisplayManualImage(manualImage)
        ? `${manualImage.autor || 'Autor não informado'} · ${manualImage.licenca || 'Licença não informada'} · Fonte: `
        : `${manualImage.autor || 'Autor não informado'} · ${manualImage.licenca || 'Direitos não informados'} · foto não incorporada; referência: `;
      imageCredit.appendChild(document.createTextNode(note));
      if (manualImage.sourceUrl) {
        const sourceLink = document.createElement('a');
        sourceLink.href = manualImage.sourceUrl;
        sourceLink.target = '_blank';
        sourceLink.rel = 'noopener noreferrer';
        sourceLink.textContent = `${manualImage.sourceName || 'Fonte'} · ${manualImage.titulo || ''} · ${manualImage.ano || ''}`.trim();
        imageCredit.appendChild(sourceLink);
      }
      imageCredit.hidden = false;
    }
  }
  const visibleManualImages = manualImages.filter(canDisplayManualImage).length;
  const imagesStatus = document.getElementById('modal-country-images-status');
  if (imagesStatus) {
    imagesStatus.hidden = false;
    imagesStatus.textContent = manualImage?.sourceUrl && (manualImage.authorized === false || !manualImage.url)
      ? 'A referência está cadastrada, mas url está vazio ou sem autorização. Use uma URL direta de imagem e confirme o direito de exibição.'
      : visibleManualImages
        ? `${visibleManualImages} de 3 imagens manuais exibidas.`
        : 'As imagens dos países serão adicionadas manualmente.';
  }
  safeSet('modal-country-region', regionName);
  safeSet('modal-country-name', country.nome || '');
  activeWeatherCountryId = country.id;
  safeSet('modal-country-metric', country.metric || '');
  safeSet('modal-country-area', country.area || 'Área regional em observação');
  safeSet('modal-country-impact', country.impact || 'Pressão sobre serviços essenciais');
  safeSet('modal-country-help', country.help || 'Apoiar pessoas vulneráveis e seguir alertas');
  safeSet('modal-country-contingency', country.contingency || `Não há uma orientação de continuidade específica cadastrada para ${country.nome}.`);
  const countryReference = document.getElementById('modal-country-reference');
  if (countryReference) {
    const referenceUrl = /^https?:\/\//i.test(country.link || '') ? country.link : '';
    countryReference.href = referenceUrl;
    countryReference.textContent = country.id === 'brasil' && referenceUrl
      ? 'Consultar focos de queimadas no portal oficial do INPE'
      : referenceUrl ? `Abrir fonte relacionada: ${country.link}` : 'Orientações preventivas e de sobrevivência: conteúdo educativo da PMPC; confirme decisões com a Defesa Civil local.';
    countryReference.hidden = false;
  }
  safeInner('modal-country-hazards', (country.hazards || []).map(id => {
    const hazard = window.ANOMALY_DATA ? window.ANOMALY_DATA[id] : null;
    return hazard ? `<div class="country-hazard-item"><strong>${hazard.title}</strong></div>` : '';
  }).join(''));
  safeSet('modal-weather-state', `Consultando ${country.city || 'o local'}…`);
  safeSet('modal-weather-updated', 'Dados meteorológicos atuais estimados pela API Open-Meteo.');
  safeSet('modal-weather-temp', '…');
  safeSet('modal-weather-feels', '…');
  safeSet('modal-weather-rain', '…');
  safeSet('modal-weather-wind', '…');
  safeSet('modal-weather-humidity', '…');
  safeSet('modal-weather-rain-forecast', 'Carregando previsão diária…');
  loadCountryWeather(country);
  loadNearbyEonetEvent(country);

  // --- Fonte do dado (sem plágio) ---
  const linhaFonte = `Orientações educativas específicas para ${country.nome}: PMPC. Dados meteorológicos: Open-Meteo. Eventos ativos próximos: NASA EONET.`;
  const happeningTxt = country.happening || `Não há um diagnóstico específico cadastrado para ${country.nome}; consulte os eventos e alertas locais abaixo.`;
  const avoidTxt = country.avoid || `Não há medidas específicas cadastradas para ${country.nome}; siga as orientações da Defesa Civil local.`;
  const survivalTxt = country.survival || `Não há um protocolo específico cadastrado para ${country.nome}; confirme as instruções com as autoridades locais.`;
  safeSet('modal-happening-desc', happeningTxt);
  safeSet('modal-avoid-desc', avoidTxt);
  safeSet('modal-survival-steps', survivalTxt);
  safeSet('modal-continuity-source', linhaFonte);
  safeSet('modal-happening-source', linhaFonte);
  safeSet('modal-avoid-source', linhaFonte);
  safeSet('modal-survival-source', linhaFonte);

  const prohibitedBox = document.getElementById('modal-prohibited-list');
  if (prohibitedBox) {
    prohibitedBox.innerHTML = '';
    (country.prohibited || []).forEach(item => {
      const div = document.createElement('div');
      div.className = 'modal-prohibited-item';
      div.textContent = item;
      prohibitedBox.appendChild(div);
    });
  }

  document.getElementById('country-modal').classList.add('active');
}

function closeCountryModal() {
  document.getElementById('country-modal').classList.remove('active');
}

// --------------------------------------------------------------------------
// DOSSIÊ DE ANOMALIA (terremoto, furacão, etc.)
// --------------------------------------------------------------------------
function openAnomalyDossier(anomalyId) {
  const anomaly = window.ANOMALY_DATA ? window.ANOMALY_DATA[anomalyId] : null;
  if (!anomaly) return;
  safeSetImg('modal-anomaly-img', window.ANOMALY_IMAGES ? (window.ANOMALY_IMAGES[anomalyId] || '') : '');
  const imgEl = document.getElementById('modal-anomaly-img');
  if (imgEl) imgEl.alt = `Imagem de ${anomaly.title}`;
  safeSet('modal-anomaly-type', `Dossiê de autoproteção · ${anomaly.short}`);
  safeSet('modal-anomaly-name', anomaly.title);
  safeSet('modal-anomaly-lead', 'Protocolo ampliado para entender o risco, reduzir a exposição, ajudar a rede e atravessar as primeiras horas.');
  safeSet('modal-anomaly-happening', window.ANOMALY_HAPPENING ? (window.ANOMALY_HAPPENING[anomalyId] || '') : '');
  safeSet('modal-anomaly-avoid', `${anomaly.avoid || ''} ${anomaly.help || ''}`.trim());
  safeSet('modal-anomaly-survive', anomaly.survive || '');
  safeSet('modal-anomaly-kit', window.ANOMALY_KITS ? (window.ANOMALY_KITS[anomalyId] || '') : '');
  document.getElementById('anomaly-modal').classList.add('active');
}

function closeAnomalyDossier() {
  document.getElementById('anomaly-modal').classList.remove('active');
}

// --------------------------------------------------------------------------
// VOLTAR PARA A PÁGINA INICIAL (sem abrir arquivos da pasta)
// --------------------------------------------------------------------------
function goToHome() {
  document.body.classList.remove('country-page');
  closeCountryModal();
  history.pushState({}, '', window.location.pathname);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  return false;
}

// Expõe funções globalmente
window.pmpcApi = {
  loadContinentDossier,
  loadCountryWeather,
  preloadCountryWeather,
  openCountryModal,
  closeCountryModal,
  openAnomalyDossier,
  closeAnomalyDossier,
  goToHome,
  findCountryById,
  openCountryInNewTab,
  weatherDescription,
  safeSet,
  safeSetImg,
  safeInner
};

document.addEventListener('DOMContentLoaded', () => {
  const countryId = new URLSearchParams(window.location.search).get('pais')
    || new URLSearchParams(window.location.hash.replace(/^#/, '')).get('pais');
  const requested = countryId ? findCountryById(countryId) : null;
  if (requested && document.getElementById('country-modal')?.classList.contains('active')) {
    openCountryModal(requested.country, requested.regionName);
  }
}, { once: true });
})();
