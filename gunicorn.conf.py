"""Safe defaults for Gunicorn when started from the repository root."""
# A request line can expose OAuth codes. A path can contain a file handle and
# Location headers can contain signed download links. Keep the fallback narrow
# even when an operator enables --access-logfile for a short diagnostic.
accesslog = None
access_log_format = "status=%(s)s duration_us=%(D)s"

# One ephemeral worker; no administrative control socket is needed.
control_socket_disable = True
