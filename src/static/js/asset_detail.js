let pinnedAttributes = [];
const openGroups = new Set();
const recentToggles = {};

function isSwitchOrValveKey(k) {
    return !!k && (k.startsWith('r') || k.startsWith('switch') || /^valvestate/i.test(k));
}

function shouldShowPin(key, itemKey) {
    if (key === 'RelayData') return false;
    if (key && /^valvestate/i.test(key)) return false;
    if (key === 'SystemData') return false;
    if (key === 'CustomNames') return false;
    if (key && key.includes('RelayNode')) return false;
    if (itemKey && isSwitchOrValveKey(itemKey) && key === 'RelayData') return false;
    return true;
}

function resolveItemLabel(attrName, itemKey) {
    if (window.currentAssetCustomNames && window.currentAssetCustomNames[itemKey]) {
        return window.currentAssetCustomNames[itemKey];
    }
    const localKey = isSwitchOrValveKey(itemKey) ? `switch_name_${ASSET_ID}_${itemKey}` : `sensor_name_${ASSET_ID}_${itemKey}`;
    const local = localStorage.getItem(localKey);
    if (local) return local;
    const isAttrKey = attrName === itemKey || /^valvestate/i.test(itemKey);
    return typeof getFriendlyLabel === 'function' ? getFriendlyLabel(itemKey, isAttrKey) : itemKey;
}

async function loadDetail() {
    try {
        // 1. Fetch Preferences First
        try {
            const prefsRes = await fetch(`${APP_PREFIX}/api/user/preferences`);
            const prefs = await prefsRes.json();
            pinnedAttributes = prefs.pinned || [];
        } catch (e) { console.error("Prefs error", e); }

        // 2. Fetch Asset
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await res.json();

        if (!asset || !asset.id) {
            document.getElementById('detailCard').innerHTML = '<div style="padding:2rem; text-align:center; color:var(--danger)">IoT Device not found or access denied.</div>';
            return;
        }

        window.currentAssetCustomNames = parseCustomNames(asset);
        window.currentAssetIsValve = isValveAsset(asset);

        document.getElementById('assetName').textContent = asset.name;

        // Update Last Update Text
        if (asset.lastActivityTimestamp) {
            document.getElementById('lastUpdateText').textContent = `• Updated ${timeAgo(asset.lastActivityTimestamp)}`;
        } else {
            document.getElementById('lastUpdateText').textContent = '';
        }

        const attrContainer = document.getElementById('attributesList');
        if (!asset.attributes || Object.keys(asset.attributes).length === 0) {
            attrContainer.innerHTML = '<div style="font-style:italic; color:var(--text-muted)">No attributes found.</div>';
        } else {
            // Define grouping rules in requested order
            const groupingRules = [
                { name: "Switches", pattern: /^(relaydata|relay)/i, priority: 1 },
                { name: "Valves", pattern: /^valvestate/i, priority: 1 },
                { name: "Sensors", pattern: /^(envdata|moisturedata)/i, priority: 2 },
                { name: "Timers", pattern: /^timer/i, priority: 3 },
                { name: "Nutritions", pattern: /^npk/i, priority: 4 },
                { name: "Rules", pattern: /^ruletargets/i, priority: 5 },
                { name: "System Data", pattern: /^systemdata/i, priority: 6 },
                { name: "Device Info", pattern: /^(device|asset|id|status|type)/i, priority: 7 },
                { name: "Configuration", pattern: /^(config|setting|mode)/i, priority: 8 }
            ];

            // Group attributes
            const grouped = {};
            for (const [key, rawVal] of Object.entries(asset.attributes)) {
                if (key === 'CustomNames') continue;
                // Hide Thresholds
                if (key.toLowerCase().includes('threshold')) continue;

                let val = rawVal;
                if (typeof val === 'string') {
                    const trimmedVal = val.trim();
                    if (trimmedVal.startsWith('{') || trimmedVal.startsWith('[')) {
                        try { val = JSON.parse(trimmedVal); } catch (e) {}
                    }
                }

                const rule = groupingRules.find(r => r.pattern.test(key));
                const groupName = rule ? rule.name : "Sensors";
                if (!grouped[groupName]) {
                    grouped[groupName] = { attributes: {}, priority: rule ? rule.priority : 1 };
                }
                grouped[groupName].attributes[key] = val;
            }

            // Sort groups by priority
            const sortedGroups = Object.entries(grouped).sort((a, b) => a[1].priority - b[1].priority);

            // Custom sort: Non-numbered keys first, then by numeric suffix
            const customSort = (a, b) => {
                const getSuffix = (str) => {
                    const match = str.match(/(\d+)$/);
                    return match ? parseInt(match[0], 10) : -1;
                };

                const suffixA = getSuffix(a);
                const suffixB = getSuffix(b);

                if (suffixA !== suffixB) {
                    return suffixA - suffixB;
                }
                return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
            };

            // Render grouped attributes
            let html = '';
            for (const [groupName, groupData] of sortedGroups) {
                const attrCount = Object.keys(groupData.attributes).length;
                const groupId = groupName.replace(/[^a-zA-Z0-9]/g, '');
                const isOpen = openGroups.has(groupId);

                // Sort attributes within group
                const sortedAttrKeys = Object.keys(groupData.attributes).sort(customSort);

                html += `
                    <div style="margin-bottom:1.5rem; border:1px solid var(--border); border-radius:8px; overflow:hidden;">
                        <div 
                            onclick="toggleGroup('${groupId}')" 
                            style="background:#f8f9fa; padding:1rem 1.5rem; cursor:pointer; display:flex; justify-content:space-between; align-items:center; user-select:none;"
                        >
                            <div style="font-weight:600; font-size:1.05rem; color:#333;">
                                ${groupName} <span style="color:var(--text-muted); font-weight:400; font-size:0.9rem;">(${attrCount})</span>
                            </div>
                            <span id="icon-${groupId}" style="transition:transform 0.2s; transform: ${isOpen ? 'rotate(0deg)' : 'rotate(-90deg)'};">▼</span>
                        </div>
                        <div id="${groupId}" style="display:${isOpen ? 'block' : 'none'};">
                            <div class="attributes-grid">
                `;

                for (const key of sortedAttrKeys) {
                    const val = groupData.attributes[key];
                    // Format value based on type
                    let displayVal = '';
                    if (key === 'RuleTargets') {
                        let rulesCount = 0;
                        let rulesList = [];
                        if (val && typeof val === 'object') {
                            rulesList = Object.keys(val);
                            rulesCount = rulesList.length;
                        }

                        if (rulesCount === 0) {
                            displayVal = '<div style="color:#999; font-style:italic;">No active rule targets</div>';
                        } else {
                            displayVal = `
                                <div style="display:flex; flex-direction:column; gap:0.5rem;">
                                    <div style="font-weight:600; color:var(--primary);">${rulesCount} Target(s) Configured</div>
                                    <div style="display:flex; flex-wrap:wrap; gap:0.5rem;">
                                        ${rulesList.map(r => `<span style="background:#eef; color:var(--primary); padding:2px 8px; border-radius:12px; font-size:0.85rem;">${r}</span>`).join('')}
                                    </div>
                                </div>
                             `;
                        }
                    } else if (isBooleanLike(val) && key.toLowerCase() !== 'systemdata') {
                        const boolVal = toBool(val);
                        if (groupName === 'Switches' || groupName === 'Valves') {
                            displayVal = `
                                <span style="font-weight:700; color:${boolVal ? '#27ae60' : '#e74c3c'}; font-size:0.95rem;">
                                    ${boolVal ? 'ON' : 'OFF'}
                                </span>
                            `;
                        } else {
                            displayVal = `
                                <div style="display:flex; align-items:center; gap:10px;">
                                    <label class="toggle-switch">
                                        <input type="checkbox" ${boolVal ? 'checked' : ''} onchange="toggleAttribute('${key}', this.checked)">
                                        <span class="slider"></span>
                                    </label>
                                    <span style="font-weight:600; color:${boolVal ? 'var(--primary)' : 'var(--text-muted)'}; min-width:30px;">
                                        ${boolVal ? 'ON' : 'OFF'}
                                    </span>
                                </div>
                            `;
                        }
                    } else if (typeof val === 'object' && val !== null) {
                        if (key.toLowerCase().startsWith('timer')) {
                            const isActive = String(val['Status']).toUpperCase() === 'ON' || String(val['Status']).toUpperCase() === 'ACTIVE';
                            const onTime = `${String(val['OnHour'] || 0).padStart(2, '0')}:${String(val['OnMinute'] || 0).padStart(2, '0')}`;
                            const offTime = `${String(val['OffHour'] || 0).padStart(2, '0')}:${String(val['OffMinute'] || 0).padStart(2, '0')}`;

                            displayVal = `
                                <div style="display:flex; flex-wrap:wrap; gap:1rem; margin-bottom:1rem;">
                                    <div style="padding:1rem; background:#fff; border-radius:6px; flex:1; min-width:250px; 
                                                border:1px solid #e0e0e0; box-shadow:0 1px 3px rgba(0,0,0,0.05);">
                                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
                                            <div style="font-weight:700; color:#555;">${getFriendlyLabel(key)}</div>
                                            <div style="font-weight:700; color:${isActive ? 'var(--success)' : '#999'}; font-size:0.9rem;">${isActive ? 'ACTIVE' : 'INACTIVE'}</div>
                                        </div>
                                        <div style="display:flex; justify-content:space-between; border-top:1px solid #eee; padding-top:0.5rem;">
                                            <div style="text-align:center;">
                                                <div style="font-size:0.7rem; color:#999;">START</div>
                                                <div style="font-weight:700; color:#333;">${onTime}</div>
                                            </div>
                                            <div style="text-align:center;">
                                                <div style="font-size:0.7rem; color:#999;">END</div>
                                                <div style="font-weight:700; color:#333;">${offTime}</div>
                                            </div>
                                        </div>

                                        <!-- Days -->
                                        ${val['Days'] ? `
                                        <div style="padding-top:0.75rem;">
                                            <div style="font-size:0.7rem; color:#999; margin-bottom:2px;">DAYS</div>
                                            <div style="font-size:0.85rem; color:#333; font-weight:600;">${val['Days']}</div>
                                        </div>` : ''}

                                        <!-- Outputs -->
                                        ${(() => {
                                            const outNums = parseTimerOutputNumbers(val['Outputs']);
                                            const rawOut = val['Outputs'] ? String(val['Outputs']).trim() : '';
                                            if (outNums.length === 0 && (!rawOut || rawOut.toUpperCase() === 'NONE')) return '';
                                            const outDisplay = outNums.length > 0
                                                ? outNums.map(n => escapeHtml(resolveOutputNumberLabel(n, ASSET_ID, window.currentAssetCustomNames, window.currentAssetIsValve))).join(', ')
                                                : escapeHtml(rawOut);
                                            return `
                                                <div style="padding-top:0.75rem;">
                                                    <div style="font-size:0.7rem; color:#999; margin-bottom:2px;">${window.currentAssetIsValve ? 'VALVES' : 'SWITCHES'}</div>
                                                    <div style="font-size:0.85rem; color:#333; font-weight:600;">${outDisplay}</div>
                                                </div>
                                            `;
                                        })()}

                                         <div style="margin-top:0.75rem; text-align:center; font-size:0.8rem; color:var(--primary); cursor:pointer; font-weight:600;" onclick="location.href='${APP_PREFIX}/timers'">
                                            Edit in Timers Page →
                                        </div>
                                    </div>
                                </div>
                             `;
                        } else if (key.toLowerCase().includes('npk')) {
                            // Dedicated NPK Grouping by Zone/Probe
                            const zoneMap = { 1: [], 2: [], 3: [], 4: [] };
                            const standaloneNPK = [];
                            Object.keys(val).forEach(k => {
                                const m = k.match(/(0?[1-4])$/);
                                if (m) {
                                    const zNum = parseInt(m[1], 10);
                                    if (zoneMap[zNum]) {
                                        zoneMap[zNum].push({ k, v: val[k] });
                                    } else {
                                        standaloneNPK.push({ k, v: val[k] });
                                    }
                                } else {
                                    standaloneNPK.push({ k, v: val[k] });
                                }
                            });

                            const metricPriority = (k) => {
                                const lower = k.toLowerCase();
                                if (lower.includes('moisture') || (lower.startsWith('m') && !lower.startsWith('moisture0'))) return 1;
                                if (lower.includes('temp') || lower.startsWith('t')) return 2;
                                if (lower.includes('conduct') || lower.includes('ec') || lower.startsWith('c')) return 3;
                                if (lower.includes('ph')) return 4;
                                if (lower.includes('nitro') || lower.startsWith('n')) return 5;
                                if (lower.includes('phosph') || lower.startsWith('p')) return 6;
                                if (lower.includes('potass') || lower.startsWith('k')) return 7;
                                return 8;
                            };

                            displayVal = '<div style="display:flex; flex-direction:column; gap:0.75rem;">';
                            [1, 2, 3, 4].forEach(zNum => {
                                const items = zoneMap[zNum];
                                if (!items || items.length === 0) return;
                                items.sort((a, b) => metricPriority(a.k) - metricPriority(b.k));
                                const zoneTitle = resolveItemLabel(key, `zone${zNum}`) !== `zone${zNum}` ? resolveItemLabel(key, `zone${zNum}`) : `Zone ${zNum} (Probe ${zNum})`;

                                displayVal += `
                                    <div style="background:#f8f9fa; border:1px solid #e1e4e8; border-radius:6px; padding:0.75rem;">
                                        <div style="font-weight:700; color:#333; font-size:0.9rem; margin-bottom:0.5rem; display:flex; justify-content:space-between; align-items:center;">
                                            <span>${zoneTitle}</span>
                                        </div>
                                        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(130px, 1fr)); gap:0.5rem;">
                                `;
                                items.forEach(item => {
                                    const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                    const starColor = isPinned ? '#f1c40f' : '#ccc';
                                    const starIcon = isPinned ? '★' : '☆';
                                    const itemLabel = resolveItemLabel(key, item.k);
                                    const editBtn = `<button onclick="renameDetailItem('${key}', '${item.k}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;
                                    const pinBtn = shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">${starIcon}</button>` : '';

                                    displayVal += `
                                        <div style="background:#fff; border:1px solid #dee2e6; border-radius:4px; padding:0.4rem 0.6rem; display:flex; flex-direction:column; justify-content:space-between;">
                                            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                                                <span style="font-size:0.72rem; font-weight:700; color:#666; text-transform:uppercase; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${itemLabel}">${itemLabel}</span>
                                                <div style="display:flex; align-items:center; gap:2px;">
                                                    ${editBtn}
                                                    ${pinBtn}
                                                </div>
                                            </div>
                                            <div style="font-weight:700; color:#222; font-size:0.95rem;">${formatSensorValue(item.v, item.k, key)}</div>
                                        </div>
                                    `;
                                });
                                displayVal += `</div></div>`;
                            });

                            if (standaloneNPK.length > 0) {
                                displayVal += `<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(130px, 1fr)); gap:0.5rem; margin-top:0.5rem;">`;
                                standaloneNPK.forEach(item => {
                                    const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                    const starColor = isPinned ? '#f1c40f' : '#ccc';
                                    const starIcon = isPinned ? '★' : '☆';
                                    const itemLabel = resolveItemLabel(key, item.k);
                                    const editBtn = `<button onclick="renameDetailItem('${key}', '${item.k}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;
                                    const pinBtn = shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">${starIcon}</button>` : '';

                                    displayVal += `
                                        <div style="background:#fff; border:1px solid #dee2e6; border-radius:4px; padding:0.4rem 0.6rem;">
                                            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                                                <span style="font-size:0.72rem; font-weight:700; color:#666; text-transform:uppercase;" title="${itemLabel}">${itemLabel}</span>
                                                <div style="display:flex; align-items:center; gap:2px;">
                                                    ${editBtn}
                                                    ${pinBtn}
                                                </div>
                                            </div>
                                            <div style="font-weight:700; color:#222; font-size:0.95rem;">${formatSensorValue(item.v, item.k, key)}</div>
                                        </div>
                                    `;
                                });
                                displayVal += `</div>`;
                            }
                            displayVal += '</div>';
                        } else if (key === 'EnvData') {
                            displayVal = '<div style="display:flex; flex-direction:column; gap:0.75rem;">';
                            if (val['light'] !== undefined) {
                                const item = { k: 'light', v: val['light'] };
                                const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                const starColor = isPinned ? '#f1c40f' : '#ccc';
                                const starIcon = isPinned ? '★' : '☆';
                                const itemLabel = resolveItemLabel(key, item.k);
                                const editBtn = `<button onclick="renameDetailItem('${key}', '${item.k}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;
                                const pinBtn = shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">${starIcon}</button>` : '';

                                displayVal += `
                                    <div style="background:#f8f9fa; border:1px solid #e1e4e8; border-radius:6px; padding:0.6rem 0.8rem; display:flex; justify-content:space-between; align-items:center;">
                                        <div style="display:flex; align-items:center; gap:6px;">
                                            <span style="font-size:0.85rem; font-weight:700; color:#444;">${itemLabel}</span>
                                            ${editBtn}
                                        </div>
                                        <div style="display:flex; align-items:center; gap:8px;">
                                            <span style="font-weight:700; color:var(--primary); font-size:1rem;">${formatSensorValue(item.v, item.k, key)}</span>
                                            ${pinBtn}
                                        </div>
                                    </div>
                                `;
                            }

                            const portTitles = {
                                0: 'Main Board (Port 0)',
                                1: 'Port 1 (Ext)',
                                2: 'Port 2 (Ext)',
                                3: 'Port 3 (Ext)',
                                4: 'Port 4 (Ext)'
                            };

                            [0, 1, 2, 3, 4].forEach(pNum => {
                                const tempKey = val[`temperature${pNum}`] !== undefined ? `temperature${pNum}` : (val[`t${pNum}`] !== undefined ? `t${pNum}` : null);
                                const humKey = val[`humidity${pNum}`] !== undefined ? `humidity${pNum}` : (val[`h${pNum}`] !== undefined ? `h${pNum}` : null);
                                if (!tempKey && !humKey) return;

                                const portItems = [];
                                if (tempKey) portItems.push({ k: tempKey, v: val[tempKey] });
                                if (humKey) portItems.push({ k: humKey, v: val[humKey] });

                                displayVal += `
                                    <div style="background:#fff; border:1px solid #dee2e6; border-radius:6px; padding:0.6rem 0.8rem;">
                                        <div style="font-size:0.75rem; font-weight:700; color:#888; text-transform:uppercase; margin-bottom:0.4rem;">${portTitles[pNum]}</div>
                                        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:0.5rem;">
                                `;

                                portItems.forEach(item => {
                                    const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                    const starColor = isPinned ? '#f1c40f' : '#ccc';
                                    const starIcon = isPinned ? '★' : '☆';
                                    const itemLabel = resolveItemLabel(key, item.k);
                                    const editBtn = `<button onclick="renameDetailItem('${key}', '${item.k}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;
                                    const pinBtn = shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">${starIcon}</button>` : '';

                                    displayVal += `
                                        <div style="background:#f8f9fa; border:1px solid #eee; border-radius:4px; padding:0.4rem 0.6rem; display:flex; flex-direction:column;">
                                            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                                                <span style="font-size:0.72rem; font-weight:600; color:#555;" title="${itemLabel}">${itemLabel}</span>
                                                <div style="display:flex; align-items:center; gap:2px;">
                                                    ${editBtn}
                                                    ${pinBtn}
                                                </div>
                                            </div>
                                            <div style="font-weight:700; color:#222; font-size:0.95rem;">${formatSensorValue(item.v, item.k, key)}</div>
                                        </div>
                                    `;
                                });
                                displayVal += `</div></div>`;
                            });
                            displayVal += '</div>';
                        } else if (key === 'RelayData') {
                            displayVal = '<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(180px, 1fr)); gap:0.6rem;">';
                            const relayKeys = Object.keys(val).sort(customSort);
                            relayKeys.forEach(relayKey => {
                                const itemVal = val[relayKey];
                                const isRecent = recentToggles[`${ASSET_ID}_${key}_${relayKey}`] && (Date.now() - recentToggles[`${ASSET_ID}_${key}_${relayKey}`] < 5000);
                                const boolVal = isRecent ? recentToggles[`${ASSET_ID}_${key}_${relayKey}_val`] : toBool(itemVal);
                                const itemLabel = resolveItemLabel(key, relayKey);
                                const editBtn = `<button onclick="renameDetailItem('${key}', '${relayKey}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;

                                displayVal += `
                                    <div style="background:#f8f9fa; border:1px solid #dee2e6; border-radius:6px; padding:0.6rem 0.8rem; display:flex; justify-content:space-between; align-items:center;">
                                        <div style="display:flex; align-items:center; gap:4px; max-width:75%;">
                                            <span style="font-weight:600; color:#333; font-size:0.9rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(itemLabel)}">${escapeHtml(itemLabel)}</span>
                                            ${editBtn}
                                        </div>
                                        <span style="font-weight:700; color:${boolVal ? '#27ae60' : '#e74c3c'}; font-size:0.9rem;">${boolVal ? 'ON' : 'OFF'}</span>
                                    </div>
                                `;
                            });
                            displayVal += '</div>';
                        } else if (key === 'MoistureData') {
                            displayVal = '<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(160px, 1fr)); gap:0.6rem;">';
                            const mKeys = Object.keys(val).sort(customSort);
                            mKeys.forEach(mKey => {
                                const itemVal = val[mKey];
                                const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === mKey);
                                const starColor = isPinned ? '#f1c40f' : '#ccc';
                                const starIcon = isPinned ? '★' : '☆';
                                const itemLabel = resolveItemLabel(key, mKey);
                                const editBtn = `<button onclick="renameDetailItem('${key}', '${mKey}', '${itemLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px;" title="Rename">✎</button>`;
                                const pinBtn = shouldShowPin(key, mKey) ? `<button onclick="togglePin('${key}', '${mKey}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">${starIcon}</button>` : '';

                                displayVal += `
                                    <div style="background:#f8f9fa; border:1px solid #dee2e6; border-radius:6px; padding:0.6rem 0.8rem; display:flex; flex-direction:column; justify-content:space-between;">
                                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                                            <div style="display:flex; align-items:center; gap:4px; max-width:80%;">
                                                <span style="font-size:0.75rem; font-weight:700; color:#555; text-transform:uppercase; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${itemLabel}">${itemLabel}</span>
                                                ${editBtn}
                                            </div>
                                            ${pinBtn}
                                        </div>
                                        <div style="font-weight:700; color:var(--primary); font-size:1.05rem;">${formatSensorValue(itemVal, mKey, key)}</div>
                                    </div>
                                `;
                            });
                            displayVal += '</div>';
                        } else if (key === 'SystemData') {
                            const sysLabelFallbacks = {
                                name: 'Device Name',
                                heartbeat: 'Heartbeat',
                                networkstrength: 'Network Strength',
                                uptime: 'Uptime',
                                wifissid: 'Wi-Fi SSID',
                                firmwareversion: 'Firmware Version',
                                firmware: 'Firmware',
                                devicetype: 'Device Type',
                                ip: 'IP Address',
                                ipaddress: 'IP Address',
                                mac: 'MAC Address',
                                macaddress: 'MAC Address',
                                rssi: 'Signal Strength'
                            };
                            const sysOrder = [
                                'name', 'uptime', 'networkstrength', 'heartbeat',
                                'wifissid', 'ip', 'ipaddress', 'mac', 'macaddress',
                                'firmwareversion', 'firmware', 'devicetype'
                            ];
                            const formatSysLabel = (k) => {
                                const mapped = resolveItemLabel(key, k);
                                if (mapped && mapped !== k) return mapped;
                                const lower = k.toLowerCase();
                                if (sysLabelFallbacks[lower]) return sysLabelFallbacks[lower];
                                return k
                                    .replace(/([a-z])([A-Z])/g, '$1 $2')
                                    .replace(/[_-]+/g, ' ')
                                    .replace(/\b\w/g, c => c.toUpperCase());
                            };
                            const formatSysVal = (v) => {
                                if (isUnrecognizedOrPlaceholder(v)) return '--';
                                if (typeof v === 'object' && v !== null) {
                                    try { return JSON.stringify(v); } catch (e) { return '--'; }
                                }
                                return String(v).trim();
                            };
                            const sysKeys = Object.keys(val)
                                .filter(k => k.toLowerCase() !== 'timestamp')
                                .sort((a, b) => {
                                    const ia = sysOrder.indexOf(a.toLowerCase());
                                    const ib = sysOrder.indexOf(b.toLowerCase());
                                    if (ia !== -1 && ib !== -1) return ia - ib;
                                    if (ia !== -1) return -1;
                                    if (ib !== -1) return 1;
                                    return customSort(a, b);
                                });
                            if (sysKeys.length === 0) {
                                displayVal = '<div style="color:#999; font-style:italic;">No system data available</div>';
                            } else {
                                displayVal = '<div style="display:flex; flex-direction:column;">';
                                sysKeys.forEach((sysKey, idx) => {
                                    const label = formatSysLabel(sysKey);
                                    const textVal = formatSysVal(val[sysKey]);
                                    displayVal += `
                                        <div style="display:flex; justify-content:space-between; align-items:center; gap:1rem; padding:0.55rem 0.25rem; ${idx < sysKeys.length - 1 ? 'border-bottom:1px solid #eef0f2;' : ''}">
                                            <span style="font-size:0.85rem; color:var(--text-muted, #666); font-weight:500;">${escapeHtml(label)}</span>
                                            <span style="font-size:0.95rem; font-weight:600; color:#222; text-align:right; word-break:break-word;">${escapeHtml(textVal)}</span>
                                        </div>
                                    `;
                                });
                                displayVal += '</div>';
                            }
                        } else {
                            // Standard Grouping Logic for other JSON attributes
                            const keys = Object.keys(val).sort(customSort);
                            const prefixes = {};
                            keys.forEach(k => {
                                const p = k.substring(0, 2);
                                prefixes[p] = (prefixes[p] || 0) + 1;
                            });

                            const standalone = [];
                            const groups = {};
                            keys.forEach(k => {
                                const p = k.substring(0, 2);
                                if (prefixes[p] > 1) {
                                    if (!groups[p]) groups[p] = [];
                                    groups[p].push({ k, v: val[k] });
                                } else {
                                    standalone.push({ k, v: val[k] });
                                }
                            });

                            displayVal = '<div style="background:#f8f9fa; padding:0.5rem; border-radius:4px; display:flex; flex-direction:column; gap:0.6rem;">';


                            // Render Standalone First
                            standalone.forEach(item => {
                                const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                const starIcon = isPinned ? '★' : '☆';
                                const starColor = isPinned ? '#f1c40f' : '#ccc';
                                const itemLabel = resolveItemLabel(key, item.k);

                                let valueHtml;
                                if (isBooleanLike(item.v) && key.toLowerCase() !== 'systemdata') {
                                    const nestedToggleKey = `${ASSET_ID}_${key}_${item.k}`;
                                    const isRecent = recentToggles[nestedToggleKey] && (Date.now() - recentToggles[nestedToggleKey] < 5000);
                                    const boolVal = isRecent ? recentToggles[`${nestedToggleKey}_val`] : toBool(item.v);
                                    if (groupName === 'Switches' || groupName === 'Valves') {
                                        valueHtml = `<span style="font-weight:700; color:${boolVal ? '#27ae60' : '#e74c3c'};">${boolVal ? 'ON' : 'OFF'}</span>`;
                                    } else {
                                        valueHtml = `
                                    <div style="display:flex; align-items:center; gap:8px;">
                                        <label class="toggle-switch" style="transform:scale(0.8);">
                                            <input type="checkbox" ${boolVal ? 'checked' : ''} onchange="toggleNestedAttribute('${key}', '${item.k}', this.checked)">
                                            <span class="slider"></span>
                                        </label>
                                        <span style="font-weight:600; color:${boolVal ? 'var(--primary)' : 'var(--text-muted)'};">${boolVal ? 'ON' : 'OFF'}</span>
                                    </div>
                                `;
                                    }
                                } else if (['OnHour', 'OffHour', 'OnMinute', 'OffMinute'].includes(item.k)) {
                                    // Custom Wheel Picker Trigger
                                    const isHour = item.k.includes('Hour');
                                    const maxVal = isHour ? 23 : 59;
                                    const currentVal = String(item.v || '0').padStart(2, '0');

                                    valueHtml = `
                                    <div onclick="openWheelPicker(event, '${key}', '${item.k}', ${item.v || 0}, ${maxVal})"
                                        style="width:55px; padding:4px 0; border:1px solid #ccc; border-radius:4px; font-size:0.9rem; font-weight:700; text-align:center; cursor:pointer; background:#fff; color:var(--primary);">
                                        ${currentVal}
                                    </div>
                                `;
                                } else if (item.k === 'Days') {
                                    // Multi-day bubble selector
                                    const daysOrder = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
                                    const currentDays = (item.v || '').toUpperCase();
                                    const isEveryday = currentDays === 'EVERYDAY';

                                    let daysHtml = '<div style="display:flex; gap:3px; flex-wrap:nowrap;">';
                                    daysOrder.forEach(d => {
                                        const active = isEveryday || currentDays.includes(d);
                                        daysHtml += `
                                        <div onclick="event.stopPropagation(); toggleDay(event, '${key}', '${item.k}', '${d}')"
                                            title="${d}"
                                            style="width:22px; height:22px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:0.65rem; font-weight:700; cursor:pointer; transition:all 0.2s;
                                            background:${active ? 'var(--primary)' : '#f0f0f0'}; 
                                            color:${active ? 'white' : '#999'}; 
                                            border:1px solid ${active ? 'var(--primary)' : '#ddd'};">
                                            ${d[0]}
                                        </div>
                                    `;
                                    });
                                    daysHtml += '</div>';
                                    valueHtml = daysHtml;
                                } else if (item.k === 'Outputs') {
                                    // Multi-output bubble selector
                                    const isValve = window.currentAssetIsValve;
                                    const valveKeys = isValve ? getValveStateKeys(asset.attributes) : [];
                                    const outputNums = isValve
                                        ? (valveKeys.length > 0 ? valveKeys.map((vk, idx) => { const m = vk.match(/(\d+)$/); return m ? parseInt(m[1], 10) : idx + 1; }) : [1, 2])
                                        : [1, 2, 3, 4];
                                    const activeNums = parseTimerOutputNumbers(item.v);

                                    let outputsHtml = '<div style="display:flex; gap:3px; flex-wrap:nowrap;">';
                                    outputNums.forEach(num => {
                                        const active = activeNums.includes(num);
                                        const label = isValve ? `V${num}` : `${num}`;
                                        const title = escapeHtml(resolveOutputNumberLabel(num, ASSET_ID, window.currentAssetCustomNames, isValve));
                                        outputsHtml += `
                                        <div onclick="event.stopPropagation(); toggleTimerOutput(event, '${key}', '${item.k}', 'r${num}')"
                                            title="${title}"
                                            style="width:22px; height:22px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:0.65rem; font-weight:700; cursor:pointer; transition:all 0.2s;
                                            background:${active ? 'var(--primary)' : '#f0f0f0'}; 
                                            color:${active ? 'white' : '#999'}; 
                                            border:1px solid ${active ? 'var(--primary)' : '#ddd'};">
                                            ${label}
                                        </div>
                                    `;
                                    });
                                    outputsHtml += '</div>';
                                    valueHtml = outputsHtml;
                                } else {
                                    valueHtml = `<div style="color:#333; word-break:break-word;">${formatSensorValue(item.v, item.k, key)}</div>`;
                                }

                                displayVal += `
                                <div style="display:flex; border-bottom:1px solid #e1e4e8; padding:0.25rem 0.5rem; justify-content:space-between; align-items:center;">
                                    <div style="display:flex; gap:10px; width:100%; align-items:center;">
                                        <div style="font-weight:600; color:#555; min-width:80px;">${itemLabel}</div>
                                        ${valueHtml}
                                    </div>
                                    ${shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1.1rem; padding:0;">${starIcon}</button>` : ''}
                                </div>
                            `;
                            });

                            // Render Groups Side-by-Side
                            Object.entries(groups).forEach(([prefix, items]) => {
                                displayVal += `<div style="display:flex; flex-wrap:wrap; gap:0.5rem; padding:0.5rem; background:#fff; border-radius:6px; border:1px solid #dee2e6; box-shadow:0 1px 2px rgba(0,0,0,0.03);">`;
                                items.forEach((item, idx) => {
                                    const isPinned = pinnedAttributes.some(p => p.assetId === ASSET_ID && p.attributeName === key && p.key === item.k);
                                    const starColor = isPinned ? '#f1c40f' : '#ccc';
                                    const itemLabel = resolveItemLabel(key, item.k);

                                    let valueHtml;
                                    if (isBooleanLike(item.v) && key.toLowerCase() !== 'systemdata') {
                                        const nestedToggleKey = `${ASSET_ID}_${key}_${item.k}`;
                                        const isRecent = recentToggles[nestedToggleKey] && (Date.now() - recentToggles[nestedToggleKey] < 5000);
                                        const boolVal = isRecent ? recentToggles[`${nestedToggleKey}_val`] : toBool(item.v);
                                        if (groupName === 'Switches' || groupName === 'Valves') {
                                            valueHtml = `<span style="font-weight:700; color:${boolVal ? '#27ae60' : '#e74c3c'}; font-size:0.85rem;">${boolVal ? 'ON' : 'OFF'}</span>`;
                                        } else {
                                            valueHtml = `
                                            <div style="display:flex; align-items:center; gap:6px;">
                                                <label class="toggle-switch" style="transform:scale(0.7);">
                                                    <input type="checkbox" ${boolVal ? 'checked' : ''} onchange="toggleNestedAttribute('${key}', '${item.k}', this.checked)">
                                                    <span class="slider"></span>
                                                </label>
                                                <span style="font-weight:600; color:${boolVal ? 'var(--primary)' : 'var(--text-muted)'}; font-size:0.85rem;">${boolVal ? 'ON' : 'OFF'}</span>
                                            </div>
                                        `;
                                        }
                                    } else {
                                        valueHtml = `<div style="font-weight:600; color:#222; font-size:0.95rem;">${formatSensorValue(item.v, item.k, key)}</div>`;
                                    }

                                    // Render Item
                                    displayVal += `
                                        <div style="flex:1; min-width:120px; display:flex; flex-direction:column; ${idx < items.length - 1 ? 'border-right:1px solid #eee;' : ''} padding:0 0.5rem; position:relative;">
                                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                                 <div style="font-size:0.75rem; font-weight:700; color:#999; text-transform:uppercase; margin-bottom:2px;">${itemLabel}</div>
                                                 ${shouldShowPin(key, item.k) ? `<button onclick="togglePin('${key}', '${item.k}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1rem; padding:0; line-height:1;">★</button>` : ''}
                                            </div>
                                            ${valueHtml}
                                        </div>
                                    `;
                                });
                                displayVal += '</div>';
                            });
                            displayVal += '</div>';
                        }
                    } else {
                        displayVal = val;
                    }

                    const pinnedItem = pinnedAttributes.find(p => p.assetId === ASSET_ID && p.attributeName === key && !p.key);
                    const isPinned = !!pinnedItem;
                    const starIcon = isPinned ? '★' : '☆';
                    const starColor = isPinned ? '#f1c40f' : '#ccc';

                    const isTimer = key.toLowerCase().startsWith('timer');
                    const isValveAttr = /^valvestate0*\d+$/i.test(key);
                    const attrDisplayLabel = isValveAttr ? resolveItemLabel(key, key) : getFriendlyLabel(key, true);
                    const valveRenameBtn = isValveAttr
                        ? `<button onclick="renameDetailItem('${key}', '${key}', '${attrDisplayLabel.replace(/'/g, "\\'")}')" style="background:none; border:none; color:#888; cursor:pointer; font-size:0.75rem; padding:0 3px; margin-left:4px;" title="Rename">✎</button>`
                        : '';
                    const editBtn = (isPinned && key !== 'RuleTargets' && !isTimer) ? `<button onclick="renamePin('${key}')" style="background:none; border:none; color:#777; cursor:pointer; font-size:0.7rem; font-weight:600; padding:0; margin-right:8px;" title="Rename">RENAME</button>` : '';

                    const pinButtonHtml = shouldShowPin(key, null) ? `
                         <button onclick="togglePin('${key}')" style="background:none; border:none; color:${starColor}; cursor:pointer; font-size:1.2rem; padding:0;">${starIcon}</button>
                     ` : '';

                    html += `
                        <div style="padding:0.75rem; background:#fafafa; border-radius:4px; font-weight:600; color:#555; display:flex; justify-content:space-between; align-items:center;">
                            <span style="display:flex; align-items:center;">${escapeHtml(attrDisplayLabel)}${valveRenameBtn}</span>
                            <div style="display:flex; align-items:center;">
                                ${editBtn}
                                ${pinButtonHtml}
                            </div>
                        </div>
                        <div style="padding:0.75rem; border:1px solid var(--border); border-radius:4px; background:white;">${displayVal}</div>
                    `;
                }

                html += `
                            </div>
                        </div>
                    </div>
                `;
            }

            attrContainer.innerHTML = html;
        }

    } catch (e) {
        console.error(e);
        toast('Failed to load asset details');
    }
}

function toggleGroup(groupId) {
    const content = document.getElementById(groupId);
    const icon = document.getElementById('icon-' + groupId);
    if (content.style.display === 'none') {
        content.style.display = 'block';
        icon.style.transform = 'rotate(0deg)';
        openGroups.add(groupId);
    } else {
        content.style.display = 'none';
        icon.style.transform = 'rotate(-90deg)';
        openGroups.delete(groupId);
    }
}

async function toggleAttribute(attrName, newValue) {
    // Note: No event passed here usually, but if called from an event handler, 
    // it's better to ensure we handle it if we ever add it.
    try {
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/${attrName}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: newValue })
        });
        const data = await res.json();
        if (data.status === 'success') {
            toast(`${attrName} turned ${newValue ? 'ON' : 'OFF'}`);
            // loadDetail(); // Prevent flash
        } else {
            toast(`Failed to update ${attrName}: ${data.message}`);
            loadDetail();
        }
    } catch (e) {
        toast('Failed to update attribute');
        loadDetail();
    }
}

async function toggleNestedAttribute(attrName, nestedKey, newValue) {
    // Note: No event passed here usually.
    try {
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await res.json();

        if (asset && asset.attributes && asset.attributes[attrName] !== undefined) {
            let currentVal = asset.attributes[attrName];

            // If value is a JSON
            if (typeof currentVal === 'string') {
                try {
                    currentVal = JSON.parse(currentVal);
                } catch (e) {
                    console.error('Failed to parse attribute as JSON:', e);
                    toast('Failed to update: invalid data format');
                    return;
                }
            }

            if (typeof currentVal === 'object' && currentVal !== null) {
                // Convert bool/string to "ON"/"OFF"
                if (nestedKey === 'Status') {
                    currentVal[nestedKey] = newValue ? 'ON' : 'OFF';
                } else {
                    currentVal[nestedKey] = newValue;
                }

                // Optimistic UI cooldown: prevent poll from reverting this toggle for 5s
                const toggleKey = `${ASSET_ID}_${attrName}_${nestedKey}`;
                recentToggles[toggleKey] = Date.now();
                recentToggles[`${toggleKey}_val`] = newValue;
                setTimeout(() => { delete recentToggles[toggleKey]; delete recentToggles[`${toggleKey}_val`]; }, 5000);

                const updateRes = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/${attrName}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: currentVal })
                });
                const updateData = await updateRes.json();
                if (updateData.status === 'success') {
                    toast(`${nestedKey} turned ${newValue ? 'ON' : 'OFF'}`);
                    // loadDetail();
                } else {
                    toast(`Failed to update ${nestedKey}: ${updateData.message || 'Unknown error'}`);
                    loadDetail();
                }
            } else {
                toast('Failed to update: attribute is not an object');
            }
        } else {
            toast('Attribute not found');
        }
    } catch (e) {
        console.error('Toggle nested attribute error:', e);
        toast('Failed to update nested attribute');
        loadDetail();
    }
}

async function updateNestedValue(attrName, nestedKey, newValue) {
    // Timer OnHour, OnMinute
    try {
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await res.json();

        if (asset && asset.attributes && asset.attributes[attrName] !== undefined) {
            let currentVal = asset.attributes[attrName];

            if (typeof currentVal === 'string') {
                try {
                    currentVal = JSON.parse(currentVal);
                } catch (e) {
                    console.error('Failed to parse attribute as JSON:', e);
                    toast('Failed to update: invalid data format');
                    return;
                }
            }

            if (typeof currentVal === 'object' && currentVal !== null) {
                currentVal[nestedKey] = String(newValue);

                // Update UI Trigger text in Asset Detail
                const trigger = document.querySelector(`[onclick*="openWheelPicker(event, '${attrName}', '${nestedKey}'"]`);
                if (trigger) {
                    trigger.textContent = String(newValue).padStart(2, '0');
                }

                const updateRes = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/${attrName}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: currentVal })
                });
                const updateData = await updateRes.json();
                if (updateData.status === 'success') {
                    toast(`${nestedKey} updated to ${newValue}`);
                } else {
                    toast(`Failed to update ${nestedKey}: ${updateData.message || 'Unknown error'}`);
                    loadDetail();
                }
            } else {
                toast('Failed to update: attribute is not an object');
            }
        } else {
            toast('Attribute not found');
        }
    } catch (e) {
        console.error('Update nested value error:', e);
        toast('Failed to update value');
        loadDetail();
    }
}

async function toggleDay(event, attrName, nestedKey, day) {
    if (event) event.stopPropagation();
    const el = event.currentTarget;
    const isActive = el.style.background === 'var(--primary)';

    // Optimistic UI update
    el.style.background = isActive ? '#f0f0f0' : 'var(--primary)';
    el.style.color = isActive ? '#999' : 'white';
    el.style.border = `1px solid ${isActive ? '#ddd' : 'var(--primary)'}`;

    try {
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await res.json();

        if (asset && asset.attributes && asset.attributes[attrName] !== undefined) {
            let currentObj = asset.attributes[attrName];

            if (typeof currentObj === 'string') {
                try { currentObj = JSON.parse(currentObj); } catch (e) { return; }
            }

            if (typeof currentObj !== 'object' || currentObj === null) return;

            let currentDaysStr = (currentObj[nestedKey] || '').toUpperCase();
            const daysOrder = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
            let activeDays = [];

            if (currentDaysStr === 'EVERYDAY') {
                activeDays = [...daysOrder];
            } else {
                activeDays = currentDaysStr.split(',').map(d => d.trim()).filter(d => daysOrder.includes(d));
            }

            if (activeDays.includes(day)) {
                activeDays = activeDays.filter(d => d !== day);
            } else {
                activeDays.push(day);
            }

            activeDays.sort((a, b) => daysOrder.indexOf(a) - daysOrder.indexOf(b));

            let newValue = activeDays.join(',');
            if (activeDays.length === 7) newValue = 'EVERYDAY';
            if (activeDays.length === 0) newValue = 'NONE';

            currentObj[nestedKey] = newValue;

            const updateRes = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/${attrName}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: currentObj })
            });

            if ((await updateRes.json()).status === 'success') {
                toast(`Schedule updated: ${newValue}`);
                // loadDetail();
            }
        }
    } catch (e) { console.error(e); }
}

async function toggleTimerOutput(event, attrName, nestedKey, relay) {
    if (event) event.stopPropagation();
    const el = event.currentTarget;
    const isActive = el.style.background === 'var(--primary)';

    // Optimistic UI update
    el.style.background = isActive ? '#f0f0f0' : 'var(--primary)';
    el.style.color = isActive ? '#999' : 'white';
    el.style.border = `1px solid ${isActive ? '#ddd' : 'var(--primary)'}`;

    try {
        const res = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await res.json();

        if (asset && asset.attributes && asset.attributes[attrName] !== undefined) {
            let currentObj = asset.attributes[attrName];

            if (typeof currentObj === 'string') {
                try { currentObj = JSON.parse(currentObj); } catch (e) { return; }
            }

            if (typeof currentObj !== 'object' || currentObj === null) return;

            const targetNum = typeof relay === 'number'
                ? relay
                : parseInt(String(relay).replace(/^r|^out\s*/i, ''), 10);
            if (!Number.isFinite(targetNum) || targetNum <= 0) return;

            let activeNums = parseTimerOutputNumbers(currentObj[nestedKey]);
            if (activeNums.includes(targetNum)) {
                activeNums = activeNums.filter(n => n !== targetNum);
            } else {
                activeNums.push(targetNum);
            }
            activeNums = Array.from(new Set(activeNums)).sort((a, b) => a - b);

            const newValue = activeNums.map(n => `OUT ${String(n).padStart(2, '0')}`).join(',');
            currentObj[nestedKey] = newValue;

            const updateRes = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/${attrName}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: currentObj })
            });

            if ((await updateRes.json()).status === 'success') {
                toast(`Outputs updated: ${newValue || 'NONE'}`);
                // loadDetail();
            }
        }
    } catch (e) {
        console.error(e);
        toast('Failed to update timer outputs');
    }
}

async function togglePin(attrName, key) {
    try {
        // Check if already pinned
        const isPinned = pinnedAttributes.some(p =>
            p.assetId === ASSET_ID &&
            p.attributeName === attrName &&
            p.key === key
        );

        const payload = { assetId: ASSET_ID, attributeName: attrName };
        if (key) payload.key = key;

        // If not pinned, prompt for a custom name
        if (!isPinned) {
            // New Requirement: Don't prompt for rules or timers
            if (attrName === 'RuleTargets' || (key && key.toLowerCase().startsWith('timer'))) {
                // Determine default friendly name
                if (attrName === 'RuleTargets') payload.displayName = 'My Rules';
                else payload.displayName = key; // Use key (friendly name equivalent for now)
            } else {
                const defaultName = key ? resolveItemLabel(attrName, key) : (getFriendlyLabel(attrName, true));
                const customName = prompt('Enter a display name for this pin:', defaultName);
                if (customName === null) return; // Cancelled
                if (customName && customName.trim() !== '') {
                    payload.displayName = customName.trim();
                }
            }
        }

        const res = await fetch(`${APP_PREFIX}/api/user/preferences/pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.status === 'success') {
            toast(isPinned ? 'Removed from dashboard' : 'Pinned to dashboard');
            loadDetail();
        }
    } catch (e) { toast('Action failed'); }
}

// --- CIRCULAR WHEEL PICKER LOGIC ---
let currentPickerTarget = null;
let currentPickerValue = 0;

function openWheelPicker(e, attrName, nestedKey, currentVal, maxVal) {
    e.stopPropagation();
    const picker = document.getElementById('wheelPicker');
    const overlay = document.getElementById('wheelPickerOverlay');
    const list = document.getElementById('wheelPickerList');
    const title = document.getElementById('wheelPickerTitle');

    currentPickerTarget = { attrName, nestedKey };
    currentPickerValue = currentVal;
    title.textContent = nestedKey;

    let html = '';
    const items = [];
    for (let i = 0; i <= maxVal; i++) items.push(i);

    const addRange = () => {
        items.forEach(i => {
            const padded = String(i).padStart(2, '0');
            html += `<div class="wheel-item" data-value="${i}">${padded}</div>`;
        });
    };

    addRange(); addRange(); addRange();
    list.innerHTML = html;

    picker.style.display = 'block';
    overlay.style.display = 'block';

    const itemHeight = 50;
    const middleOffset = (maxVal + 1) * itemHeight;
    // Centering logic: ScrollTop = (index * height)
    const targetScroll = middleOffset + (currentVal * itemHeight);
    list.scrollTop = targetScroll;

    updatePickerSelection(list, currentVal);

    list.onscroll = () => {
        const topLimit = itemHeight * (maxVal + 1) * 0.5;
        const bottomLimit = itemHeight * (maxVal + 1) * 2.5;

        if (list.scrollTop < topLimit) {
            list.scrollTop += (maxVal + 1) * itemHeight;
        } else if (list.scrollTop > bottomLimit) {
            list.scrollTop -= (maxVal + 1) * itemHeight;
        }

        const centeredIdx = Math.round((list.scrollTop - middleOffset) / itemHeight);
        const normalizedIdx = (centeredIdx + (maxVal + 1)) % (maxVal + 1);
        currentPickerValue = normalizedIdx;
        updatePickerSelection(list, normalizedIdx);
    };

    overlay.onclick = closeWheelPicker;
    list.onclick = (event) => {
        const item = event.target.closest('.wheel-item');
        if (item) {
            const val = item.getAttribute('data-value');
            const targetScroll = middleOffset + (val * itemHeight);
            list.scrollTo({ top: targetScroll, behavior: 'smooth' });
        }
    };
}

function updatePickerSelection(list, val) {
    list.querySelectorAll('.wheel-item').forEach(el => {
        if (el.getAttribute('data-value') == val) el.classList.add('selected');
        else el.classList.remove('selected');
    });
}

function confirmWheelSelection() {
    if (currentPickerTarget) {
        updateNestedValue(currentPickerTarget.attrName, currentPickerTarget.nestedKey, currentPickerValue);
    }
    closeWheelPicker();
}

function closeWheelPicker() {
    document.getElementById('wheelPicker').style.display = 'none';
    document.getElementById('wheelPickerOverlay').style.display = 'none';
}

// ID Modal
function openIdModal() { 
    // Update Title with name
    const assetName = document.getElementById('assetName').textContent;
    const titleEl = document.getElementById('showIdTitle');
    if (titleEl) {
        titleEl.textContent = `${assetName} ID`;
    }

    // Generate QR Code
    const qrContainer = document.getElementById('qrCodeContainer');
    if (qrContainer) {
        qrContainer.innerHTML = ''; // Clear previous QR code if any
        new QRCode(qrContainer, {
            text: ASSET_ID,
            width: 150,
            height: 150,
            colorDark: "#000000",
            colorLight: "#ffffff",
            correctLevel: QRCode.CorrectLevel.H
        });
    }

    document.getElementById('showIdModal').classList.add('show'); 
}
function closeIdModal() { document.getElementById('showIdModal').classList.remove('show'); }
function copyIdToClipboard() {
    // Use global ASSET_ID
    if (navigator.clipboard) {
        navigator.clipboard.writeText(ASSET_ID).then(() => toast('ID copied'));
    } else {
        fallbackCopy(ASSET_ID);
    }
}

async function renamePin(attrName, key) {
    const newName = prompt('Enter a new display name:');
    if (newName === null) return;
    const trimmed = newName.trim();
    if (!trimmed) return;

    try {
        const payload = { assetId: ASSET_ID, attributeName: attrName, displayName: trimmed };
        if (key) payload.key = key;

        const res = await fetch(`${APP_PREFIX}/api/user/preferences/pin/rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.status === 'success') {
            toast('Renamed');
            loadDetail();
        } else {
            toast('Failed to rename');
        }
    } catch (e) {
        toast('Failed to rename');
    }
}

async function renameDetailItem(attrName, itemKey, currentName) {
    const newName = prompt(`Enter custom name for "${currentName}":`, currentName);
    if (newName === null) return;
    const trimmed = newName.trim();
    if (!trimmed) return;

    const isSwitch = isSwitchOrValveKey(itemKey);
    const localKey = isSwitch ? `switch_name_${ASSET_ID}_${itemKey}` : `sensor_name_${ASSET_ID}_${itemKey}`;
    localStorage.setItem(localKey, trimmed);

    try {
        const assetRes = await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}`);
        const asset = await assetRes.json();
        if (asset && asset.attributes && asset.attributes.CustomNames !== undefined) {
            const customNames = parseCustomNames(asset);
            customNames[itemKey] = trimmed;
            await fetch(`${APP_PREFIX}/api/asset/${ASSET_ID}/attribute/CustomNames`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: customNames })
            });
            toast(`Renamed to "${trimmed}"`);
        } else {
            toast(`Renamed locally to "${trimmed}"`);
        }
    } catch (e) {
        console.warn("Could not save CustomNames to server attribute:", e);
        toast(`Renamed locally to "${trimmed}"`);
    }
    loadDetail();
}

// Init
document.addEventListener('DOMContentLoaded', async () => {
    await ensureFriendlyNames();
    loadDetail();
    // Poll every 3 seconds
    setInterval(loadDetail, 3000);
});
