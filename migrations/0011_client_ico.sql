-- IČO і DIČ клієнта-фірми: друкуються на фактурі; за IČO програма знаходить фірму в ARES
ALTER TABLE clients ADD COLUMN ico TEXT;
ALTER TABLE clients ADD COLUMN dic TEXT;
