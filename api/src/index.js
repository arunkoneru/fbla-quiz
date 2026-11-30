const { app } = require('@azure/functions');
const { routes } = require('./lib/handlers');

// Register one Azure Function per route, e.g. "POST quiz/start" -> /api/quiz/start
for (const [key, handler] of Object.entries(routes)) {
  const [method, route] = key.split(' ');
  app.http(route.replace(/\//g, '-'), {
    methods: [method],
    authLevel: 'anonymous',
    route,
    handler: async (request, context) => {
      let body = {};
      if (method === 'POST') {
        try {
          body = await request.json();
        } catch {
          body = {};
        }
      }
      try {
        const res = await handler({
          method,
          body,
          headers: { 'x-auth-token': request.headers.get('x-auth-token') },
          query: Object.fromEntries(request.query.entries()),
        });
        return { status: res.status, jsonBody: res.body };
      } catch (err) {
        context.error(err);
        return { status: 500, jsonBody: { error: 'Something went wrong. Please try again.' } };
      }
    },
  });
}
