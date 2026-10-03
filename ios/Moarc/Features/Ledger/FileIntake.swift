import PDFKit
import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

/// 원본 파일을 가져오는 세 가지 경로(파일 · 문서 스캔 · 사진)와 형식 검사를 한곳에서 처리한다.
/// 가져온 바이트는 형식 검사를 통과해야만 PendingFile 이 된다. 변환은 스캔(→PDF)·사진(→JPEG)만 한다.
struct FileIntakeButtons: View {
    @Binding var files: [PendingFile]
    @Binding var error: String?
    @State private var importing = false
    @State private var scanning = false
    @State private var photoItems: [PhotosPickerItem] = []

    static let allowedTypes: [UTType] = {
        var types: [UTType] = [.pdf, .commaSeparatedText, .png, .jpeg, .spreadsheet, .data]
        for ext in ["xls", "xlsx", "doc", "docx", "hwp", "hwpx"] {
            if let type = UTType(filenameExtension: ext) { types.append(type) }
        }
        return types
    }()

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Button { importing = true } label: { Label("파일", systemImage: "folder") }
                if VNDocumentCameraViewController.isSupported {
                    Button { scanning = true } label: { Label("문서 스캔", systemImage: "doc.viewfinder") }
                }
                PhotosPicker(selection: $photoItems, maxSelectionCount: 10, matching: .images) {
                    Label("사진", systemImage: "photo")
                }
                #if DEBUG
                if UITestSupport.showsSampleFile {
                    Button("시험 PDF") {
                        do { append(try PendingFile(name: "시험-\(Self.stamp()).pdf", bytes: UITestSupport.samplePDF())) } catch { self.error = AppError.describe(error) }
                    }
                    .accessibilityIdentifier("test-file.add")
                }
                #endif
            }
            .buttonStyle(.bordered)
            .font(.footnote.weight(.semibold))
            Text(DocumentInspector.help).font(.caption).foregroundStyle(Color.moarcMuted)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: Self.allowedTypes, allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            for url in urls {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                do {
                    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                    guard size <= VaultLimits.maxFileBytes else { throw AppError.message("파일은 10MB까지 보관할 수 있습니다. (\(url.lastPathComponent))") }
                    append(try PendingFile(name: url.lastPathComponent, bytes: Data(contentsOf: url)))
                } catch {
                    self.error = "\(url.lastPathComponent): \(AppError.describe(error))"
                }
            }
        }
        .fullScreenCover(isPresented: $scanning) {
            DocumentScanner { result in
                scanning = false
                switch result {
                case .success(let data):
                    do { append(try PendingFile(name: "스캔-\(Self.stamp()).pdf", bytes: data)) } catch { self.error = AppError.describe(error) }
                case .failure(let failure):
                    self.error = AppError.describe(failure)
                case nil:
                    break
                }
            }
            .ignoresSafeArea()
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task {
                for (index, item) in items.enumerated() {
                    // 사진 보관함의 HEIC 등은 허용 형식이 아니므로 JPEG 로 저장한다.
                    guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data),
                          let jpeg = image.jpegData(compressionQuality: 0.88) else {
                        error = "사진을 불러오지 못했습니다."; continue
                    }
                    do { append(try PendingFile(name: "사진-\(Self.stamp())-\(index + 1).jpg", bytes: jpeg)) } catch { self.error = AppError.describe(error) }
                }
                photoItems = []
            }
        }
    }

    private func append(_ file: PendingFile) {
        guard !files.contains(where: { $0.hash == file.hash }) else { return }
        guard files.count < VaultLimits.maxBatchFiles else { error = "한 번에 최대 20개까지 추가할 수 있습니다."; return }
        files.append(file)
    }

    static func stamp() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return formatter.string(from: Date())
    }
}

struct PendingFileList: View {
    @Binding var files: [PendingFile]

    var body: some View {
        ForEach(files) { file in
            HStack {
                Image(systemName: file.format == "PDF" ? "doc.richtext" : (["PNG", "JPG", "JPEG"].contains(file.format) ? "photo" : "doc"))
                    .foregroundStyle(Color.moarcAccent)
                VStack(alignment: .leading) {
                    Text(file.name).font(.subheadline).lineLimit(1)
                    Text("\(file.format) · \(DocumentInspector.formatSize(file.bytes.count))").font(.footnote).foregroundStyle(Color.moarcMuted)
                }
                Spacer()
                Button(role: .destructive) { files.removeAll { $0.id == file.id } } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("\(file.name) 제외")
            }
        }
    }
}

/// VisionKit 문서 스캐너 → 여러 쪽 PDF
struct DocumentScanner: UIViewControllerRepresentable {
    let completion: (Result<Data, Error>?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(completion: completion) }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let completion: (Result<Data, Error>?) -> Void
        init(completion: @escaping (Result<Data, Error>?) -> Void) { self.completion = completion }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            let document = PDFDocument()
            for index in 0..<scan.pageCount {
                if let page = PDFPage(image: scan.imageOfPage(at: index)) { document.insert(page, at: document.pageCount) }
            }
            if let data = document.dataRepresentation() { completion(.success(data)) } else {
                completion(.failure(AppError.message("스캔한 문서를 PDF 로 만들지 못했습니다.")))
            }
        }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { completion(nil) }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            completion(.failure(AppError.message("문서 스캔을 완료하지 못했습니다.")))
        }
    }
}

/// 원본 보관함에 파일 추가
struct DocumentIntakeView: View {
    @Environment(VaultSession.self) private var vault
    @Environment(\.dismiss) private var dismiss
    @State private var files: [PendingFile] = []
    @State private var error: String?
    @State private var pending = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    FileIntakeButtons(files: $files, error: $error)
                } footer: {
                    HelpDisclosure(text: "거래명세서·세금계산서·계약서 등 원본을 변환 없이 암호화해 이 기기에 보관합니다. 서버에는 보내지 않습니다.")
                }
                if !files.isEmpty { Section("추가할 파일 \(files.count)개") { PendingFileList(files: $files) } }
                if let error { Section { NoticeBox(text: error, tone: .danger) } }
            }
            .navigationTitle("원본 추가")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("보관") { save() }.disabled(pending || files.isEmpty)
                }
            }
        }
        .interactiveDismissDisabled(pending)
    }

    private func save() {
        pending = true
        Task {
            defer { pending = false }
            do {
                let result = try await vault.addDocuments(files)
                vault.notice = "\(result.added)개 원본을 변환 없이 암호화해 보관했습니다." + (result.duplicates > 0 ? " 같은 내용의 파일 \(result.duplicates)개는 이미 보관되어 있습니다." : "")
                dismiss()
            } catch { self.error = AppError.describe(error) }
        }
    }
}

/// 원본 목록 + 미리보기
struct DocumentList: View {
    @Environment(VaultSession.self) private var vault
    let manifest: VaultManifest
    @State private var preview: URL?
    @State private var opening: String?
    @State private var error: String?

    var body: some View {
        let linked = Dictionary(grouping: manifest.transactions.flatMap { transaction in transaction.attachments.map { ($0.hash, transaction.id) } }, by: \.0)
        let all = uniqueReferences()
        if let error { Section { NoticeBox(text: error, tone: .danger) }.listRowBackground(Color.clear) }
        Section {
            if all.isEmpty { Text("보관한 원본이 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted) }
            ForEach(all) { reference in
                Button { open(reference) } label: {
                    HStack {
                        Image(systemName: "doc.text").foregroundStyle(Color.moarcAccent)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(reference.name).font(.subheadline).foregroundStyle(Color.moarcInk).lineLimit(1)
                            Text("\(reference.format ?? "-") · \(reference.size.map(DocumentInspector.formatSize) ?? "-") · 거래 \(linked[reference.hash]?.count ?? 0)건 연결")
                                .font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                        Spacer()
                        if opening == reference.id { ProgressView() }
                    }
                }
                .disabled(opening != nil)
            }
        } header: {
            Text("원본 \(all.count)개")
        } footer: {
            HelpDisclosure(text: "열람할 때마다 복호화한 뒤 등록 해시와 일치하는지 확인합니다. 열람은 감사 기록에 기기 보고로 남습니다.")
        }
        .quickLookPreview($preview)
        .onChange(of: preview) { _, url in
            if url == nil { try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appending(path: "vault-preview")) }
        }
    }

    private func uniqueReferences() -> [AttachmentRef] {
        var seen = Set<String>()
        return (manifest.documents + manifest.transactions.flatMap(\.attachments)).filter { seen.insert($0.hash).inserted }
    }

    private func open(_ reference: AttachmentRef) {
        opening = reference.id
        error = nil
        Task {
            defer { opening = nil }
            do {
                let data = try await vault.attachmentData(reference)
                let directory = FileManager.default.temporaryDirectory.appending(path: "vault-preview", directoryHint: .isDirectory)
                try? FileManager.default.removeItem(at: directory)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let name = (try? DocumentInspector.checkName(reference.name)) != nil ? reference.name : "원본.\(reference.format?.lowercased() ?? "bin")"
                let url = directory.appending(path: name)
                try data.write(to: url, options: [.atomic, .completeFileProtection])
                preview = url
            } catch {
                self.error = AppError.describe(error)
            }
        }
    }
}
