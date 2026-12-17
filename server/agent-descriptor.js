'use strict';

module.exports = {
    id: 'directory',
    name: 'OpenVibe.Directory',
    purpose: 'Browse public, source-linked directory listings and see when each entry was last checked.',
    home: 'https://openvibe.directory',
    api: '/api/v1/entries',
    docs: '/docs',
    openapi: '/openapi.json',
    policy: {
        auth: ['none'],
        rateLimit: 'No Directory-specific rate limit is published for public reads.',
    },
};
