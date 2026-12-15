async function loadAssets() {
    try {
        const grid = document.getElementById('assetsGrid');

        const res = await fetch(`${APP_PREFIX}/api/user/assets`);
        const data = await res.json();

        const assets = Array.isArray(data) ? data : (data.assets || []);

        if (assets.length === 0) {
            grid.innerHTML = `
<div
    style="grid-column: 1/-1; text-align:center; padding:3rem; color:var(--text-muted); border:1px dashed var(--border); border-radius:8px;">
    No IoT devices linked. Click <b>+ Link New IoT Device</b> to get started.
</div>`;
            return;
        }

        grid.innerHTML = assets.map(a => {
            // Use Shared Logic
            const status = getAssetStatus(a.lastActivityTimestamp);
            const activityStatus = status.status;
            const statusColor = status.color;
            const statusDot = status.dot;

            return `
<div class="card asset-card" style="cursor:pointer; position:relative; transition:transform 0.2s; display:flex; flex-direction:column; gap:0.75rem;"
    onclick="location.href='${APP_PREFIX}/asset/${encodeURIComponent(a.name.replace(/\s+/g, '-'))}'">

    <!-- Row 1: Name and Edit -->
    <div style="display:flex; justify-content:space-between; align-items:center;">
        <div style="font-weight:700; font-size:1.2rem; color:var(--text-dark);">${a.name}</div>
        <button class="btn-ghost btn-sm" onclick="event.stopPropagation(); openEditModal('${a.id}', '${a.name.replace(/'/g, "\\'")}')"
            style="padding:2px 8px; font-size:0.8rem;">
            Edit Name
        </button>
    </div>

    <!-- Row 2: Status -->
    <div style="display:flex; align-items:center; gap:12px;">
         <div style="display:flex; align-items:center; gap:6px; font-size:0.9rem; background:#f8f9fa; padding:3px 10px; border-radius:12px; border:1px solid #eee;">
            <span>${statusDot}</span>
            <span style="color:${statusColor}; font-weight:700;">${activityStatus}</span>
            ${a.lastActivityTimestamp ? `<span style="color:#999; font-weight:400; margin-left:4px; font-size:0.8rem;">(${timeAgo(a.lastActivityTimestamp)})</span>` : ''}
        </div>
    </div>

    <div style="height:1px; background:#f0f0f0; margin:0.25rem 0;"></div>

    <!-- Row 3: Actions (Show ID, Unlink) -->
    <div style="display:flex; justify-content:space-between; align-items:center;">
        <span onclick="event.stopPropagation(); showIdModal('${a.id}', '${a.name.replace(/'/g, "\\'")}')"
            style="cursor:pointer; color:var(--primary); font-weight:600; font-size:0.9rem; border-bottom:1px dashed var(--primary);">
            Show ID
        </span>
        <button class="btn-danger btn-sm" onclick="event.stopPropagation(); unlinkAsset('${a.id}')"
            style="width:auto; padding:4px 12px; font-size:0.8rem;">Unlink</button>
    </div>
</div>
`;
        }).join('');

    } catch (e) {
        console.error(e);
        toast('Failed to load assets');
    }
}

// Link Asset Modal
function openLinkModal() { document.getElementById('linkAssetModal').classList.add('show'); }

function closeLinkModal() {
    if (typeof stopQRScanner === 'function') stopQRScanner();
    document.getElementById('linkAssetModal').classList.remove('show');
    document.getElementById('linkAssetId').value = '';
}

// QR Scanner Logic
let html5QrcodeScanner = null;

function toggleQRScanner() {
    const reader = document.getElementById('qr-reader');
    if (reader.style.display === 'none' || reader.style.display === '') {
        startQRScanner();
    } else {
        stopQRScanner();
    }
}

function startQRScanner() {
    const reader = document.getElementById('qr-reader');
    reader.style.display = 'block';

    if (!html5QrcodeScanner) {
        html5QrcodeScanner = new Html5QrcodeScanner(
            "qr-reader",
            { fps: 10, qrbox: { width: 250, height: 250 } },
            false
        );
    }

    html5QrcodeScanner.render((decodedText) => {
        document.getElementById('linkAssetId').value = decodedText;
        stopQRScanner();
        toast("QR Code Scanned!");
    }, () => {
        // Ignore single frame parsing errors
    });
}

function stopQRScanner() {
    if (html5QrcodeScanner) {
        html5QrcodeScanner.clear().catch(err => console.error("Scanner clear failed", err));
        html5QrcodeScanner = null;
    }
    const reader = document.getElementById('qr-reader');
    if (reader) reader.style.display = 'none';
}

// Edit Asset Modal
let editingOriginalName = '';
function openEditModal(id, name) {
    editingOriginalName = name || '';
    document.getElementById('editAssetId').value = id;
    const nameInput = document.getElementById('editAssetName');
    nameInput.value = name || '';
    document.getElementById('editAssetModal').classList.add('show');
}
function closeEditModal() {
    document.getElementById('editAssetModal').classList.remove('show');
}

// Show ID Modal
function showIdModal(id, name = 'IoT Device') {
    document.getElementById('displayAssetId').textContent = id;
    
    // Update Title
    const titleEl = document.getElementById('showIdTitle');
    if (titleEl) {
        titleEl.textContent = `${name} ID`;
    }
    
    // Generate QR Code
    const qrContainer = document.getElementById('qrCodeContainer');
    qrContainer.innerHTML = ''; // Clear previous QR code if any
    new QRCode(qrContainer, {
        text: id,
        width: 150,
        height: 150,
        colorDark: "#000000",
        colorLight: "#ffffff",
        correctLevel: QRCode.CorrectLevel.H
    });

    document.getElementById('showIdModal').classList.add('show');
}
function closeIdModal() {
    document.getElementById('showIdModal').classList.remove('show');
}
function copyIdToClipboard() {
    const id = document.getElementById('displayAssetId').textContent;
    if (navigator.clipboard) {
        navigator.clipboard.writeText(id).then(() => {
            toast('ID copied to clipboard');
        }).catch(() => {
            toast('Failed to copy ID');
        });
    } else {
        fallbackCopy(id);
    }
}

async function updateAssetName() {
    const id = document.getElementById('editAssetId').value;
    const newName = (document.getElementById('editAssetName').value || '').trim();

    if (!newName) return toast("Name cannot be empty");
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newName)) {
        return toast("Device name cannot be an email address");
    }
    if (newName === editingOriginalName.trim()) {
        closeEditModal();
        return;
    }

    try {
        const res = await fetch(`${APP_PREFIX}/api/user/assets/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: newName })
        });
        const data = await res.json();

        if (res.ok && data.status === 'success') {
            toast("Asset updated");
            closeEditModal();
            loadAssets(); // Refresh list
        } else {
            toast("Error: " + (data.message || "Failed to update"));
        }
    } catch (e) {
        console.error(e);
        toast("Connection error");
    }
}

// Logic
async function linkAsset() {
    const id = document.getElementById('linkAssetId').value;
    if (!id) return toast('Please enter an ID');

    try {
        const res = await fetch(`${APP_PREFIX}/api/user/assets`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ assetId: id })
        });
        const data = await res.json();

        if (data.status === 'success') {
            toast('IoT Device Linked Successfully');
            closeLinkModal();
            // Add a small delay for backend propagation
            setTimeout(loadAssets, 500);
        } else {
            toast('Error: ' + (data.message || 'Failed'));
        }
    } catch (e) {
        toast('Connection Error');
    }
}

async function unlinkAsset(id) {
    if (!confirm('Are you sure you want to unlink this asset? It will accept NO from your account.')) return;

    try {
        const res = await fetch(`${APP_PREFIX}/api/user/assets/${id}`, { method: 'DELETE' });
        const data = await res.json();

        if (data.status === 'success') {
            toast('IoT Device Unlinked');

            // Cleanup localStorage
            localStorage.removeItem(`rules_${id}`);
            localStorage.removeItem(`widget_name_${id}`);

            // Cleanup generic prefixes/patterns
            Object.keys(localStorage).forEach(key => {
                if (key.startsWith(`switch_name_${id}_`) || key.startsWith(`rule_name_${id}_`)) {
                    localStorage.removeItem(key);
                }
            });

            setTimeout(loadAssets, 500);
        } else {
            toast('Error unlinking asset');
        }
    } catch (e) {
        toast('Connection Error');
    }
}

// Init
document.addEventListener('DOMContentLoaded', () => {
    loadAssets();
});
