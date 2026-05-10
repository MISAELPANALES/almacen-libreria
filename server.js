const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const os = require('os');

const app = express();
const PORT = 3000;

// Tokens temporales para acceso a archivos
const tokens = new Map();
const TOKEN_EXPIRY = 30 * 60 * 1000; // 30 minutos

// Limpiar tokens expirados cada 5 minutos
setInterval(() => {
  const now = Date.now();
  for (const [token, data] of tokens) {
    if (data.expiresAt < now) tokens.delete(token);
  }
}, 5 * 60 * 1000);

// Crear carpetas necesarias
const uploadsDir = path.join(__dirname, 'uploads');
const dataFile = path.join(__dirname, 'books.json');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
if (!fs.existsSync(dataFile)) fs.writeFileSync(dataFile, '[]', 'utf-8');

// Configurar multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const id = uuidv4();
    cb(null, id + ext);
  }
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (['.pdf', '.epub'].includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Solo se permiten archivos PDF y EPUB'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 100 * 1024 * 1024 } // 100 MB
});

// Servir archivos estáticos
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Obtener todos los libros
app.get('/api/books', (req, res) => {
  const books = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
  res.json(books);
});

// Subir uno o varios libros
app.post('/api/upload', upload.array('books', 20), (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No se seleccionaron archivos' });
    }

    const books = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
    const nuevos = [];

    const colores = [
      '#6B2D2D', '#2D4A6B', '#3D6B3D', '#6B5B2D', '#4A2D6B',
      '#8B3A3A', '#1A5276', '#1E6B1E', '#7D6608', '#5B2C6F',
      '#922B21', '#154360', '#145A32', '#7E5109', '#4A235A',
      '#A04040', '#2E5984', '#2E7D32', '#9A7D0A', '#6C3483'
    ];

    for (const file of req.files) {
      const ext = path.extname(file.originalname).toLowerCase();
      const formato = ext.replace('.', '');
      const nombreBase = path.basename(file.originalname, ext);
      // Intentar extraer título y autor del nombre
      let titulo = nombreBase.replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
      let autor = 'Desconocido';
      if (titulo.includes(' - ')) {
        const partes = titulo.split(' - ');
        titulo = partes[0].trim();
        autor = partes.slice(1).join(' - ').trim();
      }

      const colorAleatorio = colores[Math.floor(Math.random() * colores.length)];

      const libro = {
        id: uuidv4(),
        titulo,
        autor,
        filename: file.filename,
        originalName: file.originalname,
        formato,
        color: colorAleatorio,
        ancho: Math.floor(Math.random() * 35) + 20, // 20-55px
        alto: Math.floor(Math.random() * 60) + 140, // 140-200px
        fecha: new Date().toISOString(),
        size: file.size
      };

      books.push(libro);
      nuevos.push(libro);
    }

    fs.writeFileSync(dataFile, JSON.stringify(books, null, 2), 'utf-8');
    res.json({ success: true, books: nuevos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Eliminar un libro
app.delete('/api/books/:id', (req, res) => {
  const books = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
  const index = books.findIndex(b => b.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Libro no encontrado' });

  const libro = books[index];
  // Eliminar archivo
  const filePath = path.join(uploadsDir, libro.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  books.splice(index, 1);
  fs.writeFileSync(dataFile, JSON.stringify(books, null, 2), 'utf-8');
  res.json({ success: true });
});

// Generar token para leer un libro
app.post('/api/token/:id', (req, res) => {
  const books = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
  const libro = books.find(b => b.id === req.params.id);
  if (!libro) return res.status(404).json({ error: 'Libro no encontrado' });

  const token = uuidv4();
  tokens.set(token, {
    bookId: libro.id,
    filename: libro.filename,
    expiresAt: Date.now() + TOKEN_EXPIRY
  });

  res.json({ token, formato: libro.formato, titulo: libro.titulo });
});

// Servir archivo con token
app.get('/api/file/:token', (req, res) => {
  const tokenData = tokens.get(req.params.token);
  if (!tokenData || tokenData.expiresAt < Date.now()) {
    tokens.delete(req.params.token);
    return res.status(403).json({ error: 'Acceso denegado o token expirado' });
  }

  const filePath = path.join(uploadsDir, tokenData.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Archivo no encontrado' });
  }

  // Determinar el content-type
  const ext = path.extname(tokenData.filename).toLowerCase();
  const mimeTypes = {
    '.pdf': 'application/pdf',
    '.epub': 'application/epub+zip'
  };
  const contentType = mimeTypes[ext] || 'application/octet-stream';

  // Headers para forzar visualización inline y dificultar descarga
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Enviar el archivo
  res.sendFile(filePath, {
    headers: {
      'Content-Disposition': 'inline'
    }
  });
});

// Obtener información del servidor
app.get('/api/info', (req, res) => {
  const interfaces = os.networkInterfaces();
  let ipLocal = 'localhost';
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ipLocal = iface.address;
        break;
      }
    }
    if (ipLocal !== 'localhost') break;
  }
  res.json({ ip: ipLocal, port: PORT });
});

// Manejar errores de multer
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'El archivo es demasiado grande (máx. 100 MB)' });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err.message === 'Solo se permiten archivos PDF y EPUB') {
    return res.status(400).json({ error: err.message });
  }
  next(err);
});

app.listen(PORT, '0.0.0.0', () => {
  const interfaces = os.networkInterfaces();
  console.log('\n📚 Servidor de Biblioteca Local iniciado\n');
  console.log('   Accede desde este equipo:');
  console.log(`   ➜ http://localhost:${PORT}\n`);
  console.log('   Accede desde otros dispositivos en tu red:');
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log(`   ➜ http://${iface.address}:${PORT}`);
      }
    }
  }
  console.log('\n   Presiona Ctrl+C para detener el servidor\n');
});