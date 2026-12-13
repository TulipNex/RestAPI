export function errorHandler(error, request, reply) {
  request.log.error(error);

  const statusCode = error.statusCode || 500;
  const message = error.message || 'Internal Server Error';

  reply.status(statusCode).send({
    success: false,
    error: message,
    code: error.code || 'INTERNAL_ERROR'
  });
}
