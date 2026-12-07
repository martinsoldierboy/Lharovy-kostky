# Lhářovy kostky

Základní online hra pro 2–6 hráčů. Jeden hráč založí místnost a ostatním pošle její kód.

## Spuštění

V této složce spusť příkaz v Node.js 22 nebo novějším. Projekt nevyžaduje instalaci balíčků.

```powershell
node server.mjs
```

Otevři [http://localhost:3000](http://localhost:3000) v prohlížeči. Hráči na stejné síti otevřou adresu počítače se serverem na portu 3000. Na jednom počítači můžeš připojení vyzkoušet ve dvou samostatných oknech, například v běžném a anonymním okně prohlížeče.

Pro veřejný přístup spouští hosting server příkazem `node server.mjs`. Server používá port z proměnné prostředí `PORT`, pokud ji hosting nastaví. Místnosti jsou v paměti a po vypnutí nebo restartu serveru zaniknou.

## Pravidla základní verze

- Každý začíná s pěti šestistěnnými kostkami a během kola vidí jen vlastní hod. Jedničky mají běžnou hodnotu.
- Nabídka „tři čtyřky“ znamená alespoň tři čtyřky mezi všemi hráči. Další hráč zvýší počet kostek, zvýší hodnotu při stejném počtu, nebo řekne „Lhář!“.
- Po výzvě se kostky odhalí. Když je jich s danou hodnotou méně než v nabídce, přijde o kostku nabízející. Jinak o kostku přijde vyzyvatel.
- Další kolo začíná poražený. Pokud přišel o poslední kostku, začíná další hráč v pořadí, který ještě má kostky. Poslední hráč s kostkami vyhrává.
