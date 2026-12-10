# PhotonTransfer - References

Bibliography for `LITERATURE_REVIEW.md`. Every entry was located online during the research session of 2026-12-10. Nothing here is cited from memory.

Access-note vocabulary:

- **full text read** - the paper/standard text itself was retrieved and read (PDF text extraction or HTML).
- **abstract only** - only the abstract and bibliographic metadata were seen. Numbers quoted from these entries come from the abstract.
- **could not access; details from X** - the primary URL was blocked; the stated alternative supplied the details.

Bibliographic metadata (authors, venue, pages, DOI) for almost all papers was cross-checked against the Crossref REST API (`https://api.crossref.org/works/<DOI>`). Abstracts for paywalled ACM/IEEE papers were read from the OpenAlex API (`https://api.openalex.org/works/doi:<DOI>`), which stores publisher abstracts.

---

## A. Starting references (verification status)

**[Sewpersadh2024]** V. Sewpersadh, N. Pillay, H. Xu. "Streaming QR Codes - A Survey." *IEEE Access*, vol. 12, pp. 134144-134166, 2024. DOI: 10.1109/ACCESS.2024.3461970. IEEE Xplore document 10681075 (the document number is confirmed by the Crossref record). Licence CC BY-NC-ND 4.0 per Crossref.
- Verified at: https://api.crossref.org/works/10.1109/ACCESS.2024.3461970 and https://api.openalex.org/works/doi:10.1109/ACCESS.2024.3461970
- Access: **abstract only.** https://ieeexplore.ieee.org/document/10681075 returned an empty page, the IEEE PDF endpoints returned HTTP 418, and the DOAJ record returned HTTP 403. The survey's comparison tables were NOT read.

**[Wang2020FareQR]** T. Wang, H. Han, Z. Wang. "FareQR: Fast and Reliable Screen-Camera Transfer System for Mobile Devices using QR Code." *2020 IEEE/ACM Symposium on Edge Computing (SEC)*, pp. 364-369, Nov. 2020. DOI: 10.1109/SEC50012.2020.00053.
- Verified at: https://hhannuaa.github.io/papers/sec_fareqr_2020.pdf (author copy); pages from https://api.crossref.org/works/10.1109/SEC50012.2020.00053
- Access: **full text read.**

**[Ashok2015]** A. Ashok, S. Jain, M. Gruteser, N. Mandayam, W. Yuan, K. Dana. "Capacity of screen-camera communications under perspective distortions." *Pervasive and Mobile Computing*, vol. 16, pp. 239-250, Jan. 2015. DOI: 10.1016/j.pmcj.2014.11.003.
- Verified at: https://www3.cs.stonybrook.edu/~jain/papers/shubham_pmc.pdf (author "article in press" copy); volume/pages from https://api.crossref.org/works/10.1016/j.pmcj.2014.11.003
- Access: **full text read** (author copy). The ScienceDirect URL https://www.sciencedirect.com/science/article/pii/S1574119214001849 returned HTTP 403.

**[Yokar2023]** V. N. Yokar, H. Le-Minh, Z. Ghassemlooy, W. L. Woo. "Performance evaluation technique for screen-to-camera-based optical camera communications." *IET Optoelectronics*, vol. 17, no. 4, pp. 184-193, Aug. 2023. DOI: 10.1049/ote2.12102.
- Verified at: https://api.crossref.org/works/10.1049/ote2.12102 and https://api.openalex.org/works/doi:10.1049/ote2.12102
- Access: **abstract only.** The Wiley page and PDF (https://ietresearch.onlinelibrary.wiley.com/doi/10.1049/ote2.12102) and the Northumbria research portal returned HTTP 403. No numeric result from this paper is cited.

**[Badam2019Visfer]** S. K. Badam, N. Elmqvist. "Visfer: Camera-based visual data transfer for cross-device visualization." *Information Visualization*, vol. 18, no. 1, pp. 68-93, Jan. 2019 (published online 29 Aug. 2017). DOI: 10.1177/1473871617725907.
- Verified at: https://api.crossref.org/works/10.1177%2F1473871617725907 and https://api.openalex.org/works/doi:10.1177/1473871617725907
- Access: **abstract only.** https://journals.sagepub.com/doi/10.1177/1473871617725907 returned HTTP 403. The performance-evaluation numbers were NOT read.

**[Luby2002]** M. Luby. "LT Codes." *Proc. 43rd Annual IEEE Symposium on Foundations of Computer Science (FOCS 2002)*, pp. 271-280, 2002. DOI: 10.1109/SFCS.2002.1181950.
- Verified at: https://www.mit.edu/~6.454/www_fall_2003/khisti/luby02lit.pdf ; venue/pages from https://api.crossref.org/works/10.1109/SFCS.2002.1181950
- Access: **full text read.**

**[RFC6330]** M. Luby, A. Shokrollahi, M. Watson, T. Stockhammer, L. Minder. "RaptorQ Forward Error Correction Scheme for Object Delivery." RFC 6330, IETF, Standards Track, Aug. 2011.
- Verified at: https://www.rfc-editor.org/rfc/rfc6330
- Access: **full text read** (Sections 3.3, 5.2, 5.7, 5.8 specifically).

**[RFC9285]** P. Faltstrom, F. Ljunggren, D. W. van Gulik. "The Base45 Data Encoding." RFC 9285, IETF, Informational, Aug. 2022.
- Verified at: https://www.rfc-editor.org/rfc/rfc9285
- Access: **full text read.**

**[DensoQR]** DENSO WAVE Inc. "Information capacity and versions of the QR Code" (qrcode.com version tables, versions 1-40).
- Verified at: https://www.qrcode.com/en/about/version.html . The tables are loaded by script from https://www.qrcode.com/en/about/versionPage/versionPage1_10.html , `versionPage11_20.html`, `versionPage21_30.html`, `versionPage31_40.html`; all four sub-pages were read.
- Access: **full text read.**

---

## B. Screen-camera and barcode-stream systems

**[Hranilovic2006]** S. Hranilovic, F. R. Kschischang. "A pixelated MIMO wireless optical communication system." *IEEE Journal of Selected Topics in Quantum Electronics*, vol. 12, no. 4, pp. 859-874, July 2006. DOI: 10.1109/JSTQE.2006.876601.
- Verified at: https://api.crossref.org/works/10.1109/JSTQE.2006.876601 and https://api.openalex.org/works/doi:10.1109/JSTQE.2006.876601
- Access: **abstract only.**

**[Perli2010PixNet]** S. D. Perli, N. Ahmed, D. Katabi. "PixNet: interference-free wireless links using LCD-camera pairs." *Proc. 16th Annual International Conference on Mobile Computing and Networking (MobiCom '10)*, pp. 137-148, 2010. DOI: 10.1145/1859995.1860012.
- Verified at: https://api.crossref.org/works/10.1145/1859995.1860012 and https://api.openalex.org/works/doi:10.1145/1859995.1860012 ; the same headline numbers appear in the abstract of Perli's MIT S.M. thesis at https://dspace.mit.edu/handle/1721.1/61553
- Access: **abstract only.**

**[Hao2012COBRA]** T. Hao, R. Zhou, G. Xing. "COBRA: color barcode streaming for smartphone systems." *Proc. 10th International Conference on Mobile Systems, Applications, and Services (MobiSys '12)*, pp. 85-98, 2012. DOI: 10.1145/2307636.2307645.
- Verified at: https://api.crossref.org/works/10.1145/2307636.2307645 (metadata); paper text at https://www.yumpu.com/en/document/view/4350371/cobra-color-barcode-streaming-for-smartphone-systems
- Access: **full text read via a third-party hosted copy (Yumpu).** dl.acm.org returned HTTP 403. The numbers were extracted through an automated page reader and re-checked with a second quote-only pass; re-verify against the ACM PDF before publishing them externally.

**[Hu2013LightSync]** W. Hu, H. Gu, Q. Pu. "LightSync: unsynchronized visual communication over screen-camera links." *Proc. 19th Annual International Conference on Mobile Computing & Networking (MobiCom '13)*, pp. 15-26, 2013. DOI: 10.1145/2500423.2500437.
- Verified at: https://api.crossref.org/works/10.1145/2500423.2500437 and https://api.openalex.org/works/doi:10.1145/2500423.2500437 (page range 15-26 from the citation in [Saeed2019OCC])
- Access: **abstract only.**

**[Wang2014RDCode]** A. Wang, S. Ma, C. Hu, J. Huai, C. Peng, G. Shen. "Enhancing reliability to boost the throughput over screen-camera links." *Proc. 20th Annual International Conference on Mobile Computing and Networking (MobiCom '14)*, pp. 41-52, 2014. DOI: 10.1145/2639108.2639135.
- Verified at: https://api.crossref.org/works/10.1145/2639108.2639135 and https://api.openalex.org/works/doi:10.1145/2639108.2639135
- Access: **abstract only.**

**[Hu2014Strata]** W. Hu, J. Mao, Z. Huang, Y. Xue, J. She, K. Bian, G. Shen. "Strata: layered coding for scalable visual communication." *Proc. MobiCom '14*, pp. 79-90, 2014. DOI: 10.1145/2639108.2639132.
- Verified at: https://api.crossref.org/works/10.1145/2639108.2639132 and https://api.openalex.org/works/doi:10.1145/2639108.2639132
- Access: **abstract only.**

**[LiKamWa2014Styrofoam]** R. LiKamWa, D. Ramirez, J. Holloway. "Styrofoam: a tightly packed coding scheme for camera-based visible light communication." *Proc. 1st ACM MobiCom Workshop on Visible Light Communication Systems (VLCS '14)*, pp. 27-32, 2014. DOI: 10.1145/2643164.2643169.
- Verified at: https://api.crossref.org/works/10.1145/2643164.2643169 and https://api.openalex.org/works/doi:10.1145/2643164.2643169
- Access: **abstract only.**

**[Wang2015RainBar]** Q. Wang, M. Zhou, K. Ren, T. Lei, J. Li, Z. Wang. "Rain Bar: Robust Application-Driven Visual Communication Using Color Barcodes." *2015 IEEE 35th International Conference on Distributed Computing Systems (ICDCS)*, pp. 537-546, 2015. DOI: 10.1109/ICDCS.2015.61.
- Verified at: https://api.crossref.org/works/10.1109/ICDCS.2015.61 and https://api.openalex.org/works/doi:10.1109/ICDCS.2015.61
- Access: **abstract only** (the abstract contains no numeric throughput).

**[Wang2015InFramePP]** A. Wang, Z. Li, C. Peng, G. Shen, G. Fang, B. Zeng. "InFrame++: Achieve Simultaneous Screen-Human Viewing and Hidden Screen-Camera Communication." *Proc. 13th Annual International Conference on Mobile Systems, Applications, and Services (MobiSys '15)*, pp. 181-195, 2015. DOI: 10.1145/2742647.2742652.
- Verified at: https://api.crossref.org/works/10.1145/2742647.2742652 and https://api.openalex.org/works/doi:10.1145/2742647.2742652
- Access: **abstract only.**

**[Li2015HiLight]** T. Li, C. An, X. Xiao, A. T. Campbell, X. Zhou. "Real-Time Screen-Camera Communication Behind Any Scene." *Proc. MobiSys '15*, pp. 197-211, 2015. DOI: 10.1145/2742647.2742667.
- Verified at: https://www.cs.columbia.edu/~xia/publication/mobisys15-hilight/mobisys15-hilight.pdf ; pages from https://api.crossref.org/works/10.1145/2742647.2742667
- Access: **full text read.**

**[Du2016SoftLight]** W. Du, J. C. Liando, M. Li. "SoftLight: Adaptive visible light communication over screen-camera links." *IEEE INFOCOM 2016*, pp. 1-9, Apr. 2016. DOI: 10.1109/INFOCOM.2016.7524510. Journal version: "Soft Hint Enabled Adaptive Visible Light Communication over Screen-Camera Links," *IEEE Transactions on Mobile Computing*, vol. 16, no. 2, pp. 527-537, Feb. 2017, DOI: 10.1109/TMC.2016.2551750.
- Verified at: https://api.crossref.org/works/10.1109/INFOCOM.2016.7524510 , https://api.openalex.org/works/doi:10.1109/INFOCOM.2016.7524510 and the author page https://jansencl.github.io/publication/2016-04-07_TMC-2016
- Access: **abstract only.**

**[Nguyen2016TextureCode]** V. Nguyen, Y. Tang, A. Ashok, M. Gruteser, K. Dana, W. Hu, E. Wengrowski, N. Mandayam. "High-Rate Flicker-Free Screen-Camera Communication with Spatially Adaptive Embedding." *IEEE INFOCOM 2016* (the system is named TextureCode).
- Verified at: https://www.winlab.rutgers.edu/~vietnh/docs/p1638-nguyen.pdf
- Access: **full text read.** The DOI was not verified and is therefore not given.

**[Hermans2016FOCUS]** F. Hermans, L. McNamara, G. Soros, C. Rohner, T. Voigt, E. Ngai. "FOCUS: Robust Visual Codes for Everyone." *Proc. 14th Annual International Conference on Mobile Systems, Applications, and Services (MobiSys '16)*, pp. 319-332, 2016. DOI: 10.1145/2906388.2906399.
- Verified at: https://api.crossref.org/works/10.1145/2906388.2906399 and https://api.openalex.org/works/doi:10.1145/2906388.2906399
- Access: **abstract only.**

**[Zhang2018ChromaCode]** K. Zhang, C. Wu, C. Yang, Y. Zhao, K. Huang, C. Peng, Y. Liu, Z. Yang. "ChromaCode: A Fully Imperceptible Screen-Camera Communication System." *Proc. 24th Annual International Conference on Mobile Computing and Networking (MobiCom '18)*, pp. 575-590, 2018. DOI: 10.1145/3241539.3241543.
- Verified at: https://www.cs.purdue.edu/homes/chunyi/pubs/mobicom18-zhang.pdf ; pages from https://api.crossref.org/works/10.1145/3241539.3241543
- Access: **full text read.**

**[Tran2021DeepLight]** V. Tran, G. Jayatilaka, A. Ashok, A. Misra. "DeepLight: Robust & Unobtrusive Real-time Screen-Camera Communication for Real-World Displays." *Proc. 20th International Conference on Information Processing in Sensor Networks (IPSN 2021)*, pp. 238-253, 2021. DOI: 10.1145/3412382.3458269. arXiv:2105.05092.
- Verified at: https://arxiv.org/abs/2105.05092 ; pages from https://api.crossref.org/works/10.1145/3412382.3458269
- Access: **abstract only.**

**[Saeed2019OCC]** N. Saeed, S. Guo, K.-H. Park, T. Y. Al-Naffouri, M.-S. Alouini. "Optical Camera Communications: Survey, Use Cases, Challenges, and Future Trends." arXiv:1812.01259 (v1 Dec. 2018, v3 Oct. 2019; arXiv comment says submitted to *Physical Communication*; no journal reference is listed on arXiv).
- Verified at: https://arxiv.org/abs/1812.01259 and https://arxiv.org/pdf/1812.01259
- Access: **full text read** (preprint). Used only as a secondary source for rates of systems whose own papers were not read; such figures are labelled "secondary" in the review.

---

## C. Colour and high-density 2D barcodes

**[Parikh2008HCCB]** D. Parikh, G. Jancke. "Localization and Segmentation of A 2D High Capacity Color Barcode." *2008 IEEE Workshop on Applications of Computer Vision (WACV)*, pp. 1-6, Jan. 2008. DOI: 10.1109/WACV.2008.4544033.
- Verified at: https://api.crossref.org/works/10.1109/WACV.2008.4544033
- Access: **could not access full text** (author PDF at https://faculty.cc.gatech.edu/~dparikh/Publications/ParikhJancke_WACV_2008_barcodes_update.pdf returned HTTP 403); **details from Crossref metadata and the search-engine summary of the author PDF.** No numeric claim is cited.

**[Yang2018HiQ]** Z. Yang, H. Xu, J. Deng, C. C. Loy, W. C. Lau. "Robust and Fast Decoding of High-Capacity Color QR Codes for Mobile Applications." *IEEE Transactions on Image Processing*, vol. 27, no. 12, pp. 6093-6108, Dec. 2018. DOI: 10.1109/TIP.2018.2855419. arXiv:1704.06447.
- Verified at: https://api.crossref.org/works/10.1109/TIP.2018.2855419 and https://api.openalex.org/works/doi:10.1109/TIP.2018.2855419
- Access: **abstract only.**

**[ISO23634]** ISO/IEC 23634:2022. "Information technology - Automatic identification and data capture techniques - JAB Code polychrome bar code symbology specification." First edition, Apr. 2022.
- Located at: https://www.iso.org/standard/76478.html
- Access: **could not access** (ISO page returned HTTP 403 to the fetcher; the standard text is paywalled). **Details from the search-engine listing of the ISO catalogue page and the Fraunhofer SIT press release listing.** Treat title wording as approximate; no technical claim from the standard is cited beyond "4 or 8 colours", which comes from the search summary and is marked unverified in the review.

---

## D. Erasure and fountain coding

**[MacKay2005]** D. J. C. MacKay. "Fountain codes." *IEE Proceedings - Communications*, vol. 152, no. 6, starting at p. 1062, 2005. DOI: 10.1049/ip-com:20050237.
- Verified at: https://www.inference.org.uk/mackay/fountain.pdf (author copy); venue from https://api.crossref.org/works/10.1049/ip-com:20050237
- Access: **full text read.** Note: Crossref lists only the first page (1062); the end page was not verified and is deliberately omitted.

**[Shokrollahi2006]** A. Shokrollahi. "Raptor codes." *IEEE Transactions on Information Theory*, vol. 52, no. 6, pp. 2551-2567, June 2006. DOI: 10.1109/TIT.2006.874390.
- Verified at: https://people.ece.ubc.ca/janm/Papers_RG/Shokrollahi_IT_June06.pdf ; https://api.crossref.org/works/10.1109/TIT.2006.874390
- Access: **full text read** (PDF text extraction lost most mathematical symbols, so only prose statements are cited).

**[ShokrollahiLuby2011]** A. Shokrollahi, M. Luby. "Raptor Codes." *Foundations and Trends in Communications and Information Theory*, vol. 6, no. 3-4, pp. 213-322, 2011. DOI: 10.1561/0100000060.
- Verified at: https://api.crossref.org/works/10.1561/0100000060
- Access: **abstract only.**

**[RFC5053]** M. Luby, A. Shokrollahi, M. Watson, T. Stockhammer. "Raptor Forward Error Correction Scheme for Object Delivery." RFC 5053, IETF, Standards Track, Oct. 2007.
- Verified at: https://www.rfc-editor.org/rfc/rfc5053
- Access: **full text read** (first 100,000 characters, through Section 5.7).

**[Maymounkov2002]** P. Maymounkov. "Online codes (Extended Abstract)." Technical Report TR2002-833, New York University, Nov. 2002.
- Verified at: https://cs.nyu.edu/media/publications/TR2002-833.pdf
- Access: **full text read.**

**[Ho2006RLNC]** T. Ho, M. Medard, R. Koetter, D. R. Karger, M. Effros, J. Shi, B. Leong. "A Random Linear Network Coding Approach to Multicast." *IEEE Transactions on Information Theory*, vol. 52, no. 10, pp. 4413-4430, Oct. 2006. DOI: 10.1109/TIT.2006.881746.
- Verified at: https://www.comp.nus.edu.sg/~bleong/publications/itrandom-final.pdf ; https://api.crossref.org/works/10.1109/TIT.2006.881746
- Access: **full text read** (abstract and introduction in detail).

**[Hyytia2007]** E. Hyytia, T. Tirronen, J. Virtamo. "Optimal Degree Distribution for LT Codes with Small Message Length." *IEEE INFOCOM 2007*, pp. 2576-2580, May 2007. DOI: 10.1109/INFCOM.2007.324.
- Verified at: https://esa.hi.is/pub/files/hyytia-infocom-2007.pdf (author copy; the netlab.tkk.fi mirror has an expired TLS certificate); https://api.crossref.org/works/10.1109/INFCOM.2007.324
- Access: **full text read.**

**[Bodine2008]** E. A. Bodine, M. K. Cheng. "Characterization of Luby Transform Codes with Small Message Size for Low-Latency Decoding." *2008 IEEE International Conference on Communications (ICC)*, pp. 1195-1199, 2008. DOI: 10.1109/ICC.2008.233.
- Verified at: https://api.crossref.org/works?query.bibliographic=... (Crossref title search) and https://api.openalex.org/works/doi:10.1109/ICC.2008.233
- Access: **abstract only** (the abstract contains no numbers).

---

## E. Grey literature (not peer reviewed; engineering precedents)

**[Daniluk2018txqr]** I. Daniluk. "Fountain codes and animated QR." Blog post, 1 Dec. 2018 (describes the open-source `txqr` project).
- Verified at: https://divan.dev/posts/fountaincodes/
- Access: **full text read** (charts not readable by the fetcher; only prose numbers are cited).

**[BCUR2020]** W. McNally, C. Allen. "Uniform Resources (UR): Encoding Structured Binary Data for Transport in URIs and QR Codes." Blockchain Commons Research paper BCR-2020-005, version 2.1.0 (revised 21 Aug. 2023).
- Verified at: https://github.com/BlockchainCommons/Research/blob/master/papers/bcr-2020-005-ur.md
- Access: **full text read.**

**[libcimbar]** sz3. "libcimbar: color icon matrix barcodes." Open-source project README.
- Verified at: https://github.com/sz3/libcimbar
- Access: **README read** (the linked PERFORMANCE.md was not read).

---

## F. Items searched for but NOT included

- QR Code standard ISO/IEC 18004: the ISO catalogue page (https://www.iso.org/standard/62021.html) returned HTTP 403 and the standard is paywalled. It is not cited; all QR capacity numbers come from [DensoQR].
- BSI TR-03137 (JAB Code technical guideline): no source located in this session.
- InFrame (HotNets 2014) and the Styrofoam MobiCom '14 poster: metadata seen on Crossref but no abstract read; not cited.
- A full-text copy of the LightSync, RDCode, Strata, SoftLight, RainBar and PixNet papers: not found (ACM Digital Library and IEEE Xplore block automated fetches). Only their abstracts are used.
