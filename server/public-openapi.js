'use strict';

const { kinds } = require('./sources');
const { home } = require('./agent-descriptor');

const string = { type: 'string' };
const count = { type: 'integer', minimum: 0 };
const kind = { type: 'string', enum: Object.keys(kinds) };
const date = { type: 'string', format: 'date-time' };
const url = { type: 'string', format: 'uri' };
const entry = { $ref: '#/components/schemas/Entry' };
const json = (description, schema) => ({ description, content: { 'application/json': { schema } } });
const error = (description, code) => json(description, { type: 'object', required: ['error'], properties: { error: { const: code } } });
const query = (name, schema, description) => ({ name, in: 'query', schema, description });

module.exports = {
    openapi: '3.1.0',
    info: { title: 'OpenVibe.Directory public API', version: '1.0.0', description: 'Read source-linked public directory listings. No access token is needed.' },
    servers: [{ url: home }],
    paths: {
        '/api/v1/kinds': { get: {
            operationId: 'listKinds',
            summary: 'List directory kinds and source freshness',
            responses: { 200: json('Kinds, counts and refresh status', {
                type: 'object',
                required: ['kinds', 'last_checked', 'status'],
                properties: {
                    kinds: { type: 'array', items: { type: 'object', required: ['id', 'name', 'count'], properties: { id: kind, name: string, count } } },
                    last_checked: { oneOf: [date, { type: 'null' }] },
                    status: { type: 'object', description: 'Last attempted refresh status by source.' },
                },
            }) },
        } },
        '/api/v1/entries': { get: {
            operationId: 'listEntries',
            summary: 'Search or list public entries',
            parameters: [
                query('kind', kind, 'Restrict the search to one directory.'),
                query('q', { ...string, maxLength: 120 }, 'Search names, descriptions and other listing text.'),
                query('page', { type: 'integer', minimum: 1, maximum: 1000, default: 1 }, 'One-based page, up to 50 entries per page.'),
            ],
            responses: {
                200: json('The page, with the total number of matches', {
                    type: 'object', required: ['count', 'page', 'entries'],
                    properties: { count, page: { type: 'number' }, entries: { type: 'array', maxItems: 50, items: entry } },
                }),
                400: error('Unknown directory kind', 'invalid_kind'),
            },
        } },
        '/api/v1/entries/{kind}/{slug}': { get: {
            operationId: 'getEntry',
            summary: 'Read one public entry',
            parameters: [
                { name: 'kind', in: 'path', required: true, schema: kind },
                { name: 'slug', in: 'path', required: true, schema: string },
            ],
            responses: {
                200: json('The entry and its sources', entry),
                404: error('Entry not found', 'entry.not_found'),
            },
        } },
    },
    components: { schemas: {
        Entry: {
            type: 'object',
            required: ['kind', 'id', 'slug', 'name', 'description', 'sources', 'last_checked'],
            properties: {
                kind, id: string, slug: string, name: string, description: string,
                website: { oneOf: [url, { type: 'null' }] },
                sources: { type: 'array', items: { type: 'object', required: ['url', 'checked_at'], properties: { url, checked_at: date } } },
                last_checked: date,
            },
        },
    } },
};
