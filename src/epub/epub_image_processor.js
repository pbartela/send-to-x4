/**
 * EPUB Image Processor
 * Downloads and embeds images for offline use in EPUBs
 * Works in service worker context (no DOM APIs available)
 */
const EpubImageProcessor = {
    /**
     * Process HTML content to embed images
     * @param {string} html - HTML content with potential remote images
     * @param {string} sourceUrl - Original article URL for resolving relative URLs
     * @returns {Promise<{html: string, images: Array}>}
     */
    async processImages(html, sourceUrl) {
        console.log('[EPUB Images] Processing images in HTML...');

        // Extract all img tags using regex (since DOMParser not available in service workers)
        const imgRegex = /<img[^>]+>/gi;
        const imgTags = html.match(imgRegex) || [];

        console.log('[EPUB Images] Found', imgTags.length, 'images');

        if (imgTags.length === 0) {
            return { html, images: [] };
        }

        const processedImages = [];
        const replacements = []; // Array of {oldTag, newTag, absoluteUrl}

        // Process each image tag
        for (let index = 0; index < imgTags.length; index++) {
            const imgTag = imgTags[index];

            // Extract src attribute
            const srcMatch = imgTag.match(/src=["']([^"']+)["']/i);
            if (!srcMatch) {
                console.log('[EPUB Images] No src found in tag:', imgTag);
                continue;
            }

            const src = srcMatch[1];

            // Resolve relative URLs
            const absoluteUrl = this.resolveUrl(src, sourceUrl);
            if (!absoluteUrl || !this.isValidImageUrl(absoluteUrl)) {
                console.log('[EPUB Images] Skipping invalid URL:', src);
                // Mark for removal
                replacements.push({ oldTag: imgTag, newTag: '', absoluteUrl: null });
                continue;
            }

            // Generate internal filename
            const extension = this.getImageExtension(absoluteUrl);
            const filename = `image_${index}.${extension}`;
            const internalPath = `OEBPS/images/${filename}`;

            // Create new tag with local path
            const newTag = imgTag.replace(
                /src=["'][^"']+["']/i,
                `src="images/${filename}"`
            );

            replacements.push({ oldTag: imgTag, newTag, absoluteUrl, filename, internalPath });
        }

        // Download all images in parallel
        const downloadPromises = replacements
            .filter(r => r.absoluteUrl)
            .map(async (replacement) => {
                try {
                    const data = await this.downloadImage(replacement.absoluteUrl);
                    if (data) {
                        processedImages.push({
                            filename: replacement.filename,
                            path: replacement.internalPath,
                            data: data.blob,
                            mimeType: data.mimeType,
                            originalUrl: replacement.absoluteUrl
                        });
                        console.log('[EPUB Images] Downloaded:', replacement.filename, data.mimeType);
                        return { success: true, replacement };
                    } else {
                        // Mark for removal if download failed
                        replacement.newTag = '';
                        return { success: false, replacement };
                    }
                } catch (error) {
                    console.warn('[EPUB Images] Failed to download:', replacement.absoluteUrl, error.message);
                    // Mark for removal if download failed
                    replacement.newTag = '';
                    return { success: false, replacement };
                }
            });

        await Promise.all(downloadPromises);

        console.log('[EPUB Images] Successfully processed', processedImages.length, 'images');

        // Apply all replacements to HTML
        let processedHtml = html;
        for (const replacement of replacements) {
            // Use a function to avoid issues with special characters in replacement string
            processedHtml = processedHtml.replace(replacement.oldTag, () => replacement.newTag);
        }

        return {
            html: processedHtml,
            images: processedImages
        };
    },

    /**
     * Download image from URL
     * @param {string} url
     * @returns {Promise<{blob: Blob, mimeType: string}|null>}
     */
    async downloadImage(url) {
        try {
            const response = await fetch(url, {
                signal: AbortSignal.timeout(10000), // 10 second timeout
                mode: 'cors'
            });

            if (!response.ok) {
                console.warn('[EPUB Images] HTTP error:', response.status, url);
                return null;
            }

            const blob = await response.blob();
            const mimeType = this.getMimeType(blob.type, url);

            // Validate it's actually an image
            if (!mimeType.startsWith('image/')) {
                console.warn('[EPUB Images] Not an image:', mimeType, url);
                return null;
            }

            // Size limit: 5MB per image
            if (blob.size > 5 * 1024 * 1024) {
                console.warn('[EPUB Images] Image too large:', blob.size, url);
                return null;
            }

            return { blob, mimeType };

        } catch (error) {
            console.warn('[EPUB Images] Download failed:', url, error.message);
            return null;
        }
    },

    /**
     * Resolve relative URL to absolute
     * @param {string} url
     * @param {string} baseUrl
     * @returns {string|null}
     */
    resolveUrl(url, baseUrl) {
        try {
            // Already absolute
            if (url.startsWith('http://') || url.startsWith('https://')) {
                return url;
            }

            // Data URLs - skip these
            if (url.startsWith('data:')) {
                return null;
            }

            // Resolve relative URL
            if (baseUrl) {
                return new URL(url, baseUrl).href;
            }

            return null;
        } catch (error) {
            console.warn('[EPUB Images] URL resolution failed:', url, error.message);
            return null;
        }
    },

    /**
     * Check if URL is likely a valid image
     * @param {string} url
     * @returns {boolean}
     */
    isValidImageUrl(url) {
        if (!url) return false;

        // Must be HTTP(S)
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            return false;
        }

        // Skip common tracking pixels and analytics
        const skipDomains = [
            'google-analytics.com',
            'googletagmanager.com',
            'doubleclick.net',
            'facebook.com/tr',
            'pixel',
            'analytics',
            'tracker'
        ];

        const lowerUrl = url.toLowerCase();
        if (skipDomains.some(domain => lowerUrl.includes(domain))) {
            return false;
        }

        return true;
    },

    /**
     * Get file extension from URL
     * @param {string} url
     * @returns {string}
     */
    getImageExtension(url) {
        try {
            const pathname = new URL(url).pathname;
            const match = pathname.match(/\.(jpe?g|png|gif|webp|svg)$/i);
            if (match) {
                let ext = match[1].toLowerCase();
                if (ext === 'jpg') ext = 'jpeg';
                return ext;
            }
        } catch (error) {
            // Ignore
        }
        return 'jpeg'; // Default fallback
    },

    /**
     * Get MIME type from blob type or URL
     * @param {string} blobType
     * @param {string} url
     * @returns {string}
     */
    getMimeType(blobType, url) {
        // Use blob type if available and valid
        if (blobType && blobType.startsWith('image/')) {
            return blobType;
        }

        // Fallback: guess from URL extension
        const ext = this.getImageExtension(url);
        const mimeTypes = {
            'jpeg': 'image/jpeg',
            'jpg': 'image/jpeg',
            'png': 'image/png',
            'gif': 'image/gif',
            'webp': 'image/webp',
            'svg': 'image/svg+xml'
        };

        return mimeTypes[ext] || 'image/jpeg';
    },

    /**
     * Get media-type for EPUB manifest
     * @param {string} mimeType
     * @returns {string}
     */
    getMediaType(mimeType) {
        // Normalize for EPUB
        const types = {
            'image/jpeg': 'image/jpeg',
            'image/jpg': 'image/jpeg',
            'image/png': 'image/png',
            'image/gif': 'image/gif',
            'image/webp': 'image/webp',
            'image/svg+xml': 'image/svg+xml'
        };

        return types[mimeType] || 'image/jpeg';
    }
};
