/**
 * EPUB Builder
 * Generates EPUB files from article/longpost data using JSZip
 */

// EpubBuilder will use the JSZip global from jszip.min.js (loaded via manifest)
const EpubBuilder = {
    /**
     * Generate EPUB blob from article data
     * @param {Object} article - { title, author, date, body, url }
     * @returns {Promise<Blob>} - EPUB blob
     */
    async build(article) {
        // JSZip is available globally from jszip.min.js loaded by service worker
        if (typeof JSZip === 'undefined') {
            throw new Error('JSZip not loaded');
        }

        const zip = new JSZip();
        const uuid = this.generateUuid();

        const metadata = {
            title: article.title,
            author: article.author,
            date: article.date,
            uuid: uuid
        };

        // Process images in the body HTML
        console.log('[EPUB Builder] Processing images...');
        const { html: processedHtml, images } = await EpubImageProcessor.processImages(
            article.body,
            article.url || article.sourceUrl
        );
        console.log('[EPUB Builder] Images processed:', images.length);

        // Update article body with processed HTML
        const articleWithImages = { ...article, body: processedHtml };

        // Add mimetype file (must be first and uncompressed)
        zip.file('mimetype', EpubTemplates.mimetype, { compression: 'STORE' });

        // Add container.xml in META-INF
        zip.file('META-INF/container.xml', EpubTemplates.containerXml);

        // Add content.opf (with image manifest)
        zip.file('OEBPS/content.opf', EpubTemplates.contentOpf(metadata, images));

        // Add toc.ncx
        zip.file('OEBPS/toc.ncx', EpubTemplates.tocNcx(metadata));

        // Add content.xhtml (pass full article including url)
        zip.file('OEBPS/content.xhtml', EpubTemplates.contentXhtml(articleWithImages));

        // Add images to EPUB
        for (const image of images) {
            console.log('[EPUB Builder] Adding image to zip:', image.filename);
            zip.file(image.path, image.data, { binary: true });
        }

        // Generate the EPUB as a Blob
        const epubBlob = await zip.generateAsync({
            type: 'blob',
            mimeType: 'application/epub+zip',
            compression: 'DEFLATE',
            compressionOptions: { level: 9 }
        });

        return epubBlob;
    },

    /**
     * Generate a filename for the EPUB
     * Format: @handle - YYYY-MM-DD - first words.epub
     * @param {Object} article - { title, author, date }
     * @returns {string}
     */
    generateFilename(article) {
        const parts = [];

        // Add author handle if available
        if (article.author) {
            const cleanAuthor = article.author.replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
            if (cleanAuthor) {
                parts.push('@' + cleanAuthor);
            }
        }

        // Add date (prefer extracted date, fallback to today)
        const date = article.date || new Date().toISOString().split('T')[0];
        parts.push(date);

        // Add sanitized title (first words)
        const safeTitle = Sanitizer.sanitizeFilename(article.title, 40);
        if (safeTitle) {
            parts.push(safeTitle);
        }

        return parts.join(' - ') + '.epub';
    },

    /**
     * Generate a UUID v4
     * @returns {string}
     */
    generateUuid() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    },

    /**
     * Convert Blob to ArrayBuffer for message passing
     * @param {Blob} blob 
     * @returns {Promise<ArrayBuffer>}
     */
    async blobToArrayBuffer(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(blob);
        });
    }
};
