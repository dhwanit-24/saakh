-- Security check: pin the search path of the history trigger function.
alter function private.forbid_update() set search_path = '';
