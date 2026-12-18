// A request that failed validation: tell Bubble (if we know which log it was) instead of failing silently.
const v = $input.first().json;
return [{
  json: {
    callback_ready: !!v.log_id && v.callback_ready,
    callback: {
      request_id: v.request_id || '', log_id: v.log_id || '', author_id: v.author_id || '', status: 'Failed',
      subject: '', body: '', error_type: 'validation_error',
      error_message: (v.errors || []).join('; ').slice(0, 500), completed_at: new Date().toISOString(),
    },
  },
}];
