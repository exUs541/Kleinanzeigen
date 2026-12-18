/**
 * Kleinanzeigen Plus - Image saver
 * Saves all images of an ad with a single question for the target location:
 *  - Preferred: the user picks a folder once (File System Access API). A subfolder named after
 *    the ad is created in it and all images are written there without further prompts.
 *  - Fallback (API not available): all images go into one ZIP file, i.e. one download.
 * Used by content.js. Nothing is sent anywhere: images are fetched from Kleinanzeigen and
 * written to the folder or file the user chose.
 */

const KA_FOLDER_PICKER_ID = 'ka-images';

function kaCanPickFolder() {
    return typeof window.showDirectoryPicker === 'function';
}

/**
 * Asks for the target folder. Must run directly in a click handler (needs a user gesture).
 * Returns the folder handle, null when the API is unavailable or blocked, and throws an
 * AbortError when the user cancels.
 */
async function kaPickTargetFolder() {
    if (!kaCanPickFolder()) return null;
    try {
        return await window.showDirectoryPicker({ id: KA_FOLDER_PICKER_ID, mode: 'readwrite', startIn: 'downloads' });
    } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        console.warn("KA Plus: Folder picker not available, falling back to a ZIP file.", e);
        return null;
    }
}

function kaImageExtension(blob) {
    const type = (blob.type || '').toLowerCase();
    if (type.includes('png')) return '.png';
    if (type.includes('webp')) return '.webp';
    return '.jpg';
}

function kaImageFileName(index, blob) {
    return `bild_${String(index + 1).padStart(2, '0')}${kaImageExtension(blob)}`;
}

async function kaFetchImage(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
}

// ---- ZIP fallback (store method, no compression: JPEGs are compressed already) ----

const KA_CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

function kaCrc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = KA_CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** files: [{ name, bytes: Uint8Array }] -> Blob of a ZIP archive */
function kaBuildZip(files) {
    const encoder = new TextEncoder();
    const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01, the DOS epoch
    const parts = [];
    const central = [];
    let offset = 0;

    files.forEach(({ name, bytes }) => {
        const nameBytes = encoder.encode(name);
        const crc = kaCrc32(bytes);

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true);        // version needed
        local.setUint16(6, 0x0800, true);    // UTF-8 names
        local.setUint16(8, 0, true);         // method: store
        local.setUint16(10, 0, true);        // time
        local.setUint16(12, DOS_DATE, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, bytes.length, true);
        local.setUint32(22, bytes.length, true);
        local.setUint16(26, nameBytes.length, true);
        local.setUint16(28, 0, true);        // extra length
        parts.push(local.buffer, nameBytes, bytes);

        const entry = new DataView(new ArrayBuffer(46));
        entry.setUint32(0, 0x02014b50, true);
        entry.setUint16(4, 20, true);        // version made by
        entry.setUint16(6, 20, true);        // version needed
        entry.setUint16(8, 0x0800, true);
        entry.setUint16(10, 0, true);
        entry.setUint16(12, 0, true);
        entry.setUint16(14, DOS_DATE, true);
        entry.setUint32(16, crc, true);
        entry.setUint32(20, bytes.length, true);
        entry.setUint32(24, bytes.length, true);
        entry.setUint16(28, nameBytes.length, true);
        entry.setUint32(42, offset, true);   // offset of the local header
        central.push(entry.buffer, nameBytes);

        offset += 30 + nameBytes.length + bytes.length;
    });

    const centralSize = central.reduce((sum, part) => sum + (part.byteLength ?? part.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);

    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

function kaDownloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * Fetches all images and stores them. onProgress(done, total) is called after each image.
 * dirHandle: folder from kaPickTargetFolder() or null (-> one ZIP download).
 * Returns { saved, failed, target: 'folder' | 'zip' }.
 */
async function kaSaveImages(folderName, urls, dirHandle, onProgress) {
    const results = [];
    let failed = 0;

    // Fetch sequentially: gentle on the server and keeps the order of the images.
    for (let i = 0; i < urls.length; i++) {
        try {
            results.push({ index: i, blob: await kaFetchImage(urls[i]) });
        } catch (e) {
            failed++;
            console.warn("KA Plus: Image download failed", urls[i], e);
        }
        onProgress?.(i + 1, urls.length);
    }
    if (results.length === 0) return { saved: 0, failed, target: dirHandle ? 'folder' : 'zip' };

    if (dirHandle) {
        const adFolder = await dirHandle.getDirectoryHandle(folderName, { create: true });
        for (const { index, blob } of results) {
            const file = await adFolder.getFileHandle(kaImageFileName(index, blob), { create: true });
            const writable = await file.createWritable();
            await writable.write(blob);
            await writable.close();
        }
        return { saved: results.length, failed, target: 'folder' };
    }

    const files = [];
    for (const { index, blob } of results) {
        files.push({
            name: `${folderName}/${kaImageFileName(index, blob)}`,
            bytes: new Uint8Array(await blob.arrayBuffer())
        });
    }
    kaDownloadBlob(kaBuildZip(files), `${folderName}.zip`);
    return { saved: results.length, failed, target: 'zip' };
}
